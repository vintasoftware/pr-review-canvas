// Whether a report's data still describes a changed file as the canvas shows it. A report is made
// from the working tree at some moment; since then the file may have been edited, or a pull or a
// merge may have rewritten it, even back to the same content as the canvas's head. Per file, so a
// report stays good for the files nothing touched:
//
// 1. the file on disk is the head's blob (an edit since, or a checkout of another head, fails);
// 2. the report was written after the file last changed on disk (a pull or merge since fails, even
//    one that leaves the content as the head has it, since the tests ran on what came before).
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { Git } from '../git/git.js'

export async function isFresh(
  git: Git,
  repoRoot: string,
  headSha: string,
  filePath: string,
  reportMtimeMs: number
): Promise<boolean> {
  const file = path.join(repoRoot, filePath)
  let fileMtimeMs: number
  try {
    fileMtimeMs = (await stat(file)).mtimeMs
  } catch {
    return false
  }
  if (reportMtimeMs <= fileMtimeMs) {
    return false
  }
  const onDisk = await git.hashObject(file)
  return onDisk !== null && onDisk === (await git.blobId(headSha, filePath))
}
