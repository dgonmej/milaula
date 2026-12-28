/*
 * Duplicating a board (ML-12). OneDrive takes its time, so the API starts a job and here it is asked how it goes,
 * while the board can still be used.
 */
import { api, ApiError, boardPath, send } from './api.ts';

type CopyJob = { status: 'copying' | 'done' | 'failed'; boardId?: string; error?: string };

export const startCopy = async (boardId: string) => (await send<{ id: string }>('POST', `${boardPath(boardId)}/copies`)).id;

/** The id of the new board once it is ready; throws with the message for the user if it cannot be */
export async function copiedBoard(copyId: string, wait = 2000) {
  let lost = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    let job: CopyJob;
    try {
      job = await api<CopyJob>(`/boards/copies/${encodeURIComponent(copyId)}`);
      lost = 0;
    } catch (error) {
      // A lost connection or a restart of the server: ask again a few times
      const passing = error instanceof ApiError && (error.status === 0 || error.status >= 500);
      if (passing && ++lost < 10) continue;
      throw error;
    }
    if (job.status === 'done') return job.boardId!;
    if (job.status === 'failed') throw new ApiError(job.error!, 502);
  }
}
