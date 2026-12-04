import { ClientError, requestId, type CheckinEnv } from './domain';

const key = 'presentation/opening-376c6af3149a.mp4';
const playbackWindowMs = 281_000;

interface OpeningVideo { id: string; expiresAt: number; outcome?: 'ended' | 'stopped' | 'failed' }

export function activeOpeningVideo(video?: OpeningVideo): boolean {
  return !!video && !video.outcome && video.expiresAt > Date.now();
}

export function openingVideoStatus(video?: OpeningVideo) {
  return {
    openingVideoId: activeOpeningVideo(video) ? video!.id : null,
    openingVideoFailed: video?.outcome === 'failed' || (!!video && !video.outcome && !activeOpeningVideo(video)),
  };
}

export async function changeOpeningVideo(env: CheckinEnv, start: boolean, body: Record<string, unknown>) {
  const id = requestId(start ? body.requestId : body.videoId);
  const row = await env.DB.prepare('SELECT scene, version, scene_payload FROM event_state WHERE event_id=?')
    .bind(env.CHECKIN_EVENT_ID).first<{scene: string; version: number; scene_payload: string}>();
  if (!row || row.scene !== 'idle') {
    if (!start) return;
    throw new ClientError('OPENING_VIDEO_NOT_READY', 409);
  }
  const payload = JSON.parse(row.scene_payload) as { openingVideo?: OpeningVideo; drawSessionId?: string };
  if (start) {
    if (payload.openingVideo?.id === id) return;
    if (activeOpeningVideo(payload.openingVideo) || !payload.drawSessionId) throw new ClientError('OPENING_VIDEO_NOT_READY', 409);
    if (body.expectedVersion !== row.version) throw new ClientError('VERSION_CONFLICT', 409);
    if (!await env.PORTRAITS.head(key)) throw new ClientError('OPENING_VIDEO_UNAVAILABLE', 409);
    const video = { id, expiresAt: Date.now() + playbackWindowMs };
    const result = await env.DB.prepare(`UPDATE event_state SET scene_payload=json_set(scene_payload,'$.openingVideo',json(?)),version=version+1
      WHERE event_id=? AND version=? AND scene='idle'`).bind(JSON.stringify(video),env.CHECKIN_EVENT_ID,row.version).run();
    if (!result.meta.changes) throw new ClientError('VERSION_CONFLICT', 409);
    return;
  }

  const outcome = body.outcome;
  if (outcome !== 'ended' && outcome !== 'stopped' && outcome !== 'failed') throw new ClientError('INVALID_OPENING_VIDEO_OUTCOME', 400);
  await env.DB.prepare(`UPDATE event_state SET scene_payload=json_set(scene_payload,'$.openingVideo.outcome',?),version=version+1
    WHERE event_id=? AND scene='idle' AND json_extract(scene_payload,'$.openingVideo.id')=?
      AND json_extract(scene_payload,'$.openingVideo.outcome') IS NULL`).bind(outcome,env.CHECKIN_EVENT_ID,id).run();
}

export async function openingVideoMedia(request: Request, env: CheckinEnv) {
  const metadata = await env.PORTRAITS.head(key);
  if (!metadata?.size) throw new ClientError('OPENING_VIDEO_UNAVAILABLE', 404);
  const size = metadata.size;
  const headers = new Headers({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': String(size) });
  if (request.method === 'HEAD') return new Response(null, {headers});
  const range = request.headers.get('Range');
  if (!range) {
    const object = await env.PORTRAITS.get(key);
    if (!object?.body) throw new ClientError('OPENING_VIDEO_UNAVAILABLE', 404);
    return new Response(object.body, {headers});
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const offset = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!match || !Number.isSafeInteger(offset) || offset > end) {
    return new Response(null, {status:416, headers:{'Content-Range':`bytes */${size}`}});
  }
  const length = end - offset + 1;
  const object = await env.PORTRAITS.get(key, { range: {offset,length} });
  if (!object?.body) throw new ClientError('OPENING_VIDEO_UNAVAILABLE', 404);
  headers.set('Content-Length', String(length));
  headers.set('Content-Range', `bytes ${offset}-${end}/${size}`);
  return new Response(object.body,{status:206,headers});
}
