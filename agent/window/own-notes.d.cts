export const MAX_BYTES: 65536;
export class NotesRefusal extends Error { readonly code: string; constructor(code: string); }
/** Source-private filesystem identity records, not host/requester capabilities.
 * Windows x64 uses the fixed adjacent Node-API addon; local NTFS only. Native
 * handles are bounded to each synchronous operation and joined before return.
 * Linux retains its descriptor-relative implementation. No runtime build.
 */
declare const boundaryBrand: unique symbol, fileBrand: unique symbol;
export interface ApprovedNotesBoundary { readonly [boundaryBrand]: never; }
export interface CheckedNotesSelection { readonly [fileBrand]: never; }
export function approveRoot(root: string, current: () => boolean): Promise<ApprovedNotesBoundary>;
export function selectFile(boundary: ApprovedNotesBoundary, file: string, current: () => boolean): Promise<CheckedNotesSelection>;
/** Strict UTF-8, <=64KiB, immutable content; resolves only after every close. */
export function capture(selection: CheckedNotesSelection, current: () => boolean): Promise<string>;
