/**
 * Carrying out an initialisation plan. What a new mod is made of was decided in
 * `src/mods/init.ts`; this makes the folders and writes the files, and refuses to write over
 * anything that is there already.
 *
 * Through `vscode.workspace.fs` rather than through Node: what is being written is the open
 * workspace, and the workspace is not always a folder on this disk.
 */

import * as vscode from 'vscode';
import { type AddonRequirement, type InitPlan, mergedLinesOf, requiringAddon } from '../mods/init';

/**
 * The files of the plan that are on disk already: somebody's work, and not ours to write over. A
 * file the plan merges into is not among them — what is there is kept, and at most added to.
 */
export async function existingOf(root: vscode.Uri, plan: InitPlan): Promise<string[]> {
  const found = await Promise.all(
    plan.files
      .filter((file) => file.merge === undefined)
      .map(async (file) => ((await exists(uriOf(root, file.path))) ? [file.path] : [])),
  );

  return found.flat();
}

/**
 * The files of the plan that are there already and that the plan adds to, but that could not be
 * added to: written in something other than UTF-8, which `editFile` refuses. Asked before anything
 * is written, because finding out halfway leaves half a mod behind — its `mod.enf` written, which
 * is what refuses the next attempt as a mod that is there already.
 */
export async function unmergeableOf(root: vscode.Uri, plan: InitPlan): Promise<string[]> {
  const found = await Promise.all(
    plan.files
      .filter((file) => file.merge === 'lines')
      .map(async (file) => {
        const uri = uriOf(root, file.path);
        if (!(await exists(uri))) {
          return [];
        }

        return utf8Of(await vscode.workspace.fs.readFile(uri)) === undefined ? [file.path] : [];
      }),
  );

  return found.flat();
}

/**
 * The plan, carried out under the folder given: the folders first, so the empty ones are made as
 * well, and then the files. A file writes its own folders, so the two lists need not agree.
 */
export async function createFrom(root: vscode.Uri, plan: InitPlan): Promise<void> {
  for (const folder of plan.folders) {
    await vscode.workspace.fs.createDirectory(uriOf(root, folder));
  }

  for (const file of plan.files) {
    const uri = uriOf(root, file.path);
    await vscode.workspace.fs.createDirectory(parentOf(uri));

    if (file.merge !== undefined && (await exists(uri))) {
      if (file.merge === 'lines') {
        await editFile(uri, (text) => mergedLinesOf(text, file.content));
      }
      continue;
    }

    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(file.content));
  }
}

/**
 * The new addon written into the main addon's `requiredAddons`. False where the class it was to
 * be written into is no longer in the file — which is a thing to report rather than to throw over,
 * because by then the addon itself has been made.
 */
export async function requireAddon(
  config: vscode.Uri,
  requirement: AddonRequirement,
): Promise<boolean> {
  return editFile(config, (source) => requiringAddon(source, requirement));
}

/**
 * A file somebody else wrote, edited in place: read, handed to the edit, and written back only if
 * the edit came back with something and that something is different. False where the edit had
 * nowhere to go in the file, which is for the caller to say out loud.
 *
 * Written back only in the encoding it was read in. A file saved in a code page rather than in
 * UTF-8 would have every byte outside ASCII replaced for good, so it is refused instead; a BOM it
 * had is kept.
 */
export async function editFile(
  uri: vscode.Uri,
  edit: (source: string) => string | undefined,
): Promise<boolean> {
  const bytes = await vscode.workspace.fs.readFile(uri);
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const source = utf8Of(bytes);
  if (source === undefined) {
    throw new Error(`${uri.fsPath} is not UTF-8, so it was not edited: save it as UTF-8 first.`);
  }

  const text = bom ? source.slice(1) : source;
  const written = edit(text);
  if (written === undefined) {
    return false;
  }

  if (written !== text) {
    await vscode.workspace.fs.writeFile(
      uri,
      new TextEncoder().encode(bom ? String.fromCharCode(0xfeff) + written : written),
    );
  }

  return true;
}

/** The text, BOM and all, or undefined where the bytes are not UTF-8. */
function utf8Of(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** A new file, written only where nothing is: false, and nothing written, where something is. */
export async function writeNew(uri: vscode.Uri, content: string): Promise<boolean> {
  if (await exists(uri)) {
    return false;
  }

  await vscode.workspace.fs.createDirectory(parentOf(uri));
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(content));
  return true;
}

/**
 * What a file holds, and nothing at all where it holds nothing readable: a `config.cpp` that went
 * away between the scan and the read declares no mod, which is what an empty one parses to anyway.
 * `requireAddon` reads for itself rather than through this, because a read it swallowed would have
 * it write an edited file over one it never saw.
 */
export async function textOf(uri: vscode.Uri): Promise<string> {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return '';
  }
}

/** Whether a folder holds a file of that name, which is how a mod root is recognised. */
export async function holds(folder: vscode.Uri, name: string): Promise<boolean> {
  return exists(vscode.Uri.joinPath(folder, name));
}

/** The folder a path names, which is the path itself unless it names a file. */
export async function folderAt(uri: vscode.Uri): Promise<vscode.Uri> {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return stat.type === vscode.FileType.File ? parentOf(uri) : uri;
  } catch {
    // Nothing there to ask about, so it is taken for the folder it looks like.
    return uri;
  }
}

/** A path of the plan under the root it is counted from; the plan writes `/` either way. */
function uriOf(root: vscode.Uri, path: string): vscode.Uri {
  return vscode.Uri.joinPath(root, ...path.split('/'));
}

function parentOf(uri: vscode.Uri): vscode.Uri {
  return vscode.Uri.joinPath(uri, '..');
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
