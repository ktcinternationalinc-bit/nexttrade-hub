// The browser sends bytes directly to signed private storage URLs. Keep the current
// file and next part while the panel stays open, so Retry continues where it stopped.
import { TRAINING_PART_BYTES } from './training-library';

async function uploadPart(target, bytes, put) {
  for (var attempt = 0; ; attempt++) {
    try {
      var r = await put(target, bytes);
      if (!r.error) { return; }
      // A lost reply can make a retry hit the same immutable object. Finish checks
      // every part's exact size against the original file before publishing.
      if (r.error.code === 'Duplicate' || /already exists/i.test(r.error.message)) { return; }
      throw r.error;
    } catch (e) {
      if (attempt >= 2) { throw new Error('The transfer stopped. Retry to continue uploading.'); }
      await new Promise(function (resolve) { setTimeout(resolve, 500 * (attempt + 1)); });
    }
  }
}

// extra: more fields for upload_finish (Training videos, Max 30 Dec: the folder picked with "Add a video here")
export async function uploadTrainingFile(file, note, state, post, put, progress, extra) {
  var meta = { file_name: file.name, mime_type: file.type, size_bytes: file.size };
  if (file.size > TRAINING_PART_BYTES) {
    while (state.next * TRAINING_PART_BYTES < file.size) {
      var batch = await post({ action: 'upload_parts', path: state.path, offset: state.next, size_bytes: file.size });
      if (!batch.ok || !batch.targets || !batch.targets.length || batch.part_bytes !== TRAINING_PART_BYTES) {
        throw new Error(batch.error || 'The upload could not continue. Try again.');
      }
      state.path = batch.path;
      for (var i = 0; i < batch.targets.length; i++) {
        var start = state.next * TRAINING_PART_BYTES;
        var end = Math.min(file.size, start + TRAINING_PART_BYTES);
        await uploadPart(batch.targets[i], file.slice(start, end, 'application/octet-stream'), put);
        state.next++;
        progress(Math.floor(100 * end / file.size));
      }
    }
  } else if (!state.path) {
    var target = await post(Object.assign({ action: 'upload_start' }, meta));
    if (!target.ok) { throw new Error(target.error || 'The upload could not start.'); }
    var r = await put(target, file);
    if (r.error) { throw new Error('The file did not upload (' + r.error.message + ').'); }
    state.path = target.path;
  }
  var saved = await post(Object.assign({}, extra || {}, { action: 'upload_finish', path: state.path, note: note }, meta));
  if (saved.restart) { state.path = null; state.next = 0; }
  if (!saved.ok) { throw new Error(saved.error || 'The upload could not be saved.'); }
  return saved.item;
}
