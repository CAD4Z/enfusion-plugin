/** Background updates are a profile option; the command-line flag does not share its numbering. */

import type { NoPause } from '../machine';
import { windowsPath } from '../paths';

export interface BackgroundUpdates {
  readonly path: string;
  readonly mode: NoPause;
}

/** The settings belong to the player named by -name, with the Windows account in the file name. */
export function backgroundUpdatesPathOf(profile: string, user: string, player: string): string {
  return windowsPath(profile, 'Users', player, `${user}_settings.DayZProfile`);
}

/** Replaces only pauseMode, including duplicated entries, without re-encoding the rest of a profile. */
export function backgroundUpdatesOf(text: string, mode: NoPause): string {
  const newline = text === '' || text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  const kept = lines.filter((line) => !/^\s*pauseMode\s*=/i.test(line));
  kept.push(`pauseMode=${mode};`);
  return `${kept.join(newline)}${newline}`;
}
