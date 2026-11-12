/** Upload limits shared by the browser (checks before sending) and the server (enforced while reading). */
export const MB = 1024 * 1024;
export const STEP_FILE_LIMIT = 20 * MB;
/** One STEP upload request; the browser sends large selections in several requests. */
export const STEP_REQUEST_LIMIT = 100 * MB;
