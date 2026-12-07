/*
 * What every command of the executable shares with the process it runs in: being asked to stop
 * (SIGINT, or a cancel file a caller names), the failure injection the black-box tests use, its
 * arguments and the machine error envelope on stdout.
 */
#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif

#include "cli.h"

#include <errno.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>

/** Set once SIGINT has come. */
static volatile sig_atomic_t interrupted = 0;

/** The cancel file a caller named, or NULL: once a file is there, the command is asked to stop. */
static const cli_char *cancel_file = NULL;

/** The SIGINT handler: it only records that the signal came. */
static void on_interrupt(int signal_value) {
    (void)signal_value;
    interrupted = 1;
}

/** Turns SIGINT into a request to stop, which the running command reads through `was_cancelled`. */
void cli_catch_interrupts(void) {
    (void)signal(SIGINT, on_interrupt);
}

/** Names the cancel file to watch from now on; NULL watches none. */
void cli_watch_cancel_file(const cli_char *path) {
    cancel_file = path;
}

/** Whether the command has been asked to stop: by SIGINT, or by the cancel file being there. */
int was_cancelled(void *context) {
    (void)context;
    return interrupted != 0 || (cancel_file != NULL && path_exists(cancel_file));
}

/** Whether a platform argument is exactly this ASCII text. */
int equals(const cli_char *left, const char *right) {
#ifdef _WIN32
    /* Each byte of the text against one wide character of the argument, up to the end of either. */
    while (*left != L'\0' && *right != '\0' && *left == (wchar_t)(unsigned char)*right) {
        ++left;
        ++right;
    }

    return *left == L'\0' && *right == '\0';
#else
    return strcmp(left, right) == 0;
#endif
}

#ifdef _WIN32
/**
 * The path as the system calls take it past MAX_PATH: made full, then marked `\\?\`, or `\\?\UNC\`
 * for a share. A path already marked `\\?\` or naming a device `\\.\` is taken as it is. Malloc'd,
 * or NULL.
 */
wchar_t *cli_long_path(const wchar_t *path) {
    const wchar_t *prefix = L"\\\\?\\";
    size_t         prefix_length;
    DWORD          needed, written;
    wchar_t       *full, *result;
    const wchar_t *tail;

    /* A marked path, or a device, is not resolved again: resolving would undo the marking. */
    if (wcsncmp(path, L"\\\\?\\", 4) == 0 || wcsncmp(path, L"\\\\.\\", 4) == 0) {
        result = malloc((wcslen(path) + 1u) * sizeof *result);

        if (result != NULL) {
            memcpy(result, path, (wcslen(path) + 1u) * sizeof *result);
        }

        return result;
    }

    /* The full path: a marked path is taken literally, so `.`, `..` and `/` go first. */
    needed = GetFullPathNameW(path, 0, NULL, NULL);

    if (needed == 0) {
        return NULL;
    }

    full = malloc((size_t)needed * sizeof *full);

    if (full == NULL) {
        return NULL;
    }

    written = GetFullPathNameW(path, needed, full, NULL);

    if (written == 0 || written >= needed) {
        free(full);
        return NULL;
    }

    /* A share `\\server\share\...` is marked `\\?\UNC\server\share\...`; a drive path `\\?\`. */
    tail = full;

    if (full[0] == L'\\' && full[1] == L'\\') {
        prefix = L"\\\\?\\UNC\\";
        tail   = full + 2;
    }

    prefix_length = wcslen(prefix);
    result        = malloc((prefix_length + wcslen(tail) + 1u) * sizeof *result);

    if (result != NULL) {
        memcpy(result, prefix, prefix_length * sizeof *result);
        memcpy(result + prefix_length, tail, (wcslen(tail) + 1u) * sizeof *result);
    }

    free(full);

    return result;
}

/** `_wfopen_s` on the long form of the path; NULL when it cannot be opened. */
FILE *cli_open(const wchar_t *path, const wchar_t *mode) {
    wchar_t *system_path = cli_long_path(path);
    FILE    *file        = NULL;

    if (system_path == NULL || _wfopen_s(&file, system_path, mode) != 0) {
        file = NULL;
    }

    free(system_path);

    return file;
}

/** `_wremove` on the long form of the path: 0 when the file was removed. */
int cli_remove(const wchar_t *path) {
    wchar_t  *system_path = cli_long_path(path);
    const int result      = system_path == NULL ? -1 : _wremove(system_path);

    free(system_path);

    return result;
}

/** `_wrename` on the long forms of both paths: 0 when the file was moved. */
int cli_rename(const wchar_t *from, const wchar_t *to) {
    wchar_t  *system_from = cli_long_path(from);
    wchar_t  *system_to   = cli_long_path(to);
    const int result      = system_from == NULL || system_to == NULL ? -1 : _wrename(system_from, system_to);

    free(system_from);
    free(system_to);

    return result;
}
#endif

/** Opens a file to read its bytes; NULL when it cannot be opened. */
FILE *open_input(const cli_char *path) {
#ifdef _WIN32
    return cli_open(path, L"rb");
#else
    return fopen(path, "rb");
#endif
}

/** Whether the environment variable `EDDS_CONVERT_FAIL` names this stage. */
int injected(const char *stage) {
    const char *requested = getenv("EDDS_CONVERT_FAIL");

    return requested != NULL && strcmp(requested, stage) == 0;
}

/** Fills `error` with the failure a test injected at `stage`, and returns an internal failure. */
edds_status injected_failure(edds_error *error, const char *stage) {
    memset(error, 0, sizeof *error);
    (void)snprintf(error->code, sizeof error->code, "injected-%s", stage);
    (void)snprintf(error->message, sizeof error->message, "A test fault was injected at transaction stage %s.", stage);

    return EDDS_INTERNAL_FAILURE;
}

/**
 * Flushes a written file and has the system put it on the disk. 1 on success; 0 when either step
 * fails, or when a test injects a failure at `stage`.
 */
int sync_output(FILE *file, const char *stage) {
    if (injected(stage)) {
        return 0;
    }

    if (fflush(file) != 0) {
        return 0;
    }

#ifdef _WIN32
    return _commit(_fileno(file)) == 0;
#else
    return fsync(fileno(file)) == 0;
#endif
}

/**
 * Reads an argument of decimal digits into `value`. 1 on success; 0 when the argument is empty,
 * holds anything but digits, or is larger than UINT32_MAX.
 */
int unsigned_argument(const cli_char *text, uint32_t *value) {
    uint64_t parsed = 0;

    if (*text == 0) {
        return 0;
    }

    while (*text != 0) {
        unsigned digit;

        if (*text < (cli_char)'0' || *text > (cli_char)'9') {
            return 0;
        }

        digit  = (unsigned)(*text - (cli_char)'0');
        parsed = parsed * 10u + digit;

        if (parsed > UINT32_MAX) {
            return 0;
        }

        ++text;
    }

    *value = (uint32_t)parsed;

    return 1;
}

/** Writes `text` to stdout as a JSON string, quoted and escaped. */
void json_string(const char *text) {
    const unsigned char *at = (const unsigned char *)text;

    putchar('"');

    /* Quotes, backslashes and control characters are escaped; every other byte goes out as is. */
    while (*at != 0) {
        switch (*at) {
            case '"':  fputs("\\\"", stdout); break;
            case '\\': fputs("\\\\", stdout); break;
            case '\b': fputs("\\b", stdout); break;
            case '\f': fputs("\\f", stdout); break;
            case '\n': fputs("\\n", stdout); break;
            case '\r': fputs("\\r", stdout); break;
            case '\t': fputs("\\t", stdout); break;
            default:
                if (*at < 0x20u) {
                    (void)printf("\\u%04x", (unsigned)*at);
                } else {
                    putchar(*at);
                }
                break;
        }

        ++at;
    }

    putchar('"');
}

/**
 * The one machine error envelope on stdout, plus a line for a human on stderr. Returns the exit
 * code, which is the status's stable category.
 */
int report_failure(edds_status status, const edds_error *error) {
    /* An error without a code or a message is reported with a stand-in for each. */
    const char *category = edds_status_category(status);
    const char *code     = error != NULL && error->code[0] != '\0' ? error->code : "unspecified";
    const char *message  = error != NULL && error->message[0] != '\0' ? error->message : "The EDDS operation failed.";

    (void)fprintf(stderr, "enfusion: %s: %s\n", category, message);

    fputs("{\"protocolVersion\":1,\"kind\":\"error\",\"error\":{\"category\":", stdout);
    json_string(category);
    fputs(",\"code\":", stdout);
    json_string(code);
    fputs(",\"message\":", stdout);
    json_string(message);
    fputs("}}\n", stdout);

    return (int)status;
}

/** A platform string as UTF-8; malloc'd, or NULL when it cannot be converted. */
char *utf8_of(const cli_char *value) {
#ifdef _WIN32
    /* Measured first, terminator included, then converted; an invalid character fails both. */
    const int needed = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, NULL, 0, NULL, NULL);
    char     *result;

    if (needed <= 0) {
        return NULL;
    }

    result = malloc((size_t)needed);

    if (result == NULL) {
        return NULL;
    }

    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, result, needed, NULL, NULL) != needed) {
        free(result);
        return NULL;
    }

    return result;
#else
    /* Here a platform string is already `char`: a plain copy. */
    const size_t size   = strlen(value);
    char        *result = malloc(size + 1u);

    if (result != NULL) {
        memcpy(result, value, size + 1u);
    }

    return result;
#endif
}

/** UTF-8 text as a platform string; malloc'd, or NULL when it cannot be converted. */
cli_char *cli_of_utf8(const char *value) {
#ifdef _WIN32
    /* Measured first, terminator included, then converted; an invalid byte sequence fails both. */
    int       needed = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value, -1, NULL, 0);
    cli_char *result;

    if (needed <= 0) {
        return NULL;
    }

    result = malloc((size_t)needed * sizeof *result);

    if (result == NULL) {
        return NULL;
    }

    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value, -1, result, needed) != needed) {
        free(result);
        return NULL;
    }

    return result;
#else
    /* Here a platform string is already `char`: a plain copy. */
    const size_t size   = strlen(value);
    cli_char    *result = malloc(size + 1u);

    if (result != NULL) {
        memcpy(result, value, size + 1u);
    }

    return result;
#endif
}

/** Asks the running command to stop at its next safe point, as SIGINT does. */
void cli_request_cancel(void) {
    interrupted = 1;
}

/** Creates the cancel file this process watches, as a caller asking it to stop would. */
void cli_cancel_through_file(void) {
    FILE *marker = NULL;

    if (cancel_file == NULL) {
        return;
    }

    /* An empty file is enough: `was_cancelled` only asks whether it is there. */
#ifdef _WIN32
    marker = cli_open(cancel_file, L"wb");
#else
    marker = fopen(cancel_file, "wb");
#endif

    if (marker != NULL) {
        (void)fclose(marker);
    }
}
