import type { ApprovedNotesBoundary, CheckedNotesSelection } from './own-notes.cjs';
/** Private fixed Windows x64 addon loader; never accepts native handle numbers. */
export function approveRoot(root: string, current: () => boolean): Promise<ApprovedNotesBoundary>;
export function selectFile(boundary: ApprovedNotesBoundary, file: string, current: () => boolean): Promise<CheckedNotesSelection>;
/** All native handles have synchronously closed before this immutable result. */
export function capture(selection: CheckedNotesSelection, current: () => boolean): Promise<string>;
