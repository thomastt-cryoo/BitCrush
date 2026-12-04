// Media orchestration only. The original image/effect engines remain unchanged.
export async function videoFrameTask(task, label, timeout = 120000) {
  let timer;
  try { return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label} timed out. Retry the export or reopen the video.`)),timeout);})]); }
  finally { clearTimeout(timer); }
}
export function waitForVideoMetadata(video, url, signal, timeout = 15000) {
  return new Promise((resolve,reject) => {
    const done = error => { clearTimeout(timer); video.removeEventListener('loadedmetadata',loaded); video.removeEventListener('error',failed); signal?.removeEventListener('abort',aborted); error ? reject(error) : resolve(); };
    const loaded = () => done();
    const failed = () => done(new Error('This video could not be decoded. Try installing the Video Engine or choosing another file.'));
    const aborted = () => done(new DOMException('Video import canceled','AbortError'));
    const timer = setTimeout(() => done(new Error('Reading video metadata timed out. Try the Video Engine or another file.')),timeout);
    video.addEventListener('loadedmetadata',loaded); video.addEventListener('error',failed); signal?.addEventListener('abort',aborted,{once:true});
    if (signal?.aborted) return aborted();
    video.src = url; video.load();
  });
}
export function releaseImportedVideo(video) {
  if (!video) return;
  URL.revokeObjectURL(video.url);
  if (video.nativeTempDir) window.electron.ffmpeg.cleanupTempDir(video.nativeTempDir).catch(() => {});
}

export async function importBundledVideo(file, options, onProgress, {
  codec, coreURL, wasmURL, fit, maxDimension, defaultFrameRate, minFrameRate, maxFrameRate, thumbnail, memoryError
}) {
  const {signal} = options;
  const progress = (phase, value, currentFrame, totalFrames, message) =>
    onProgress?.({phase, progress:value, currentFrame, totalFrames, message});
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  const abort = () => codec.terminate();
  signal?.addEventListener('abort', abort, {once:true});
  let keep = false;
  const codecURLs = [];
  try {
    progress('loading', 1, 0, 0, 'Reading video…');
    await waitForVideoMetadata(video, url, signal);
    const {duration, videoWidth, videoHeight} = video;
    video.removeAttribute('src');
    video.load();
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('The video has no valid duration');
    const {width, height, scaleFilter} = fit(videoWidth || 1920, videoHeight || 1080, options.maxDimension || maxDimension);

    progress('loading', 3, 0, 0, 'Preparing the bundled video engine…');
    const assets = await Promise.all([coreURL, wasmURL].map(async asset => {
      const response = await fetch(asset, {signal});
      if (!response.ok) throw new Error('Could not load the bundled video engine');
      return response.arrayBuffer();
    }));
    signal?.throwIfAborted();
    codecURLs.push(URL.createObjectURL(new Blob([assets[0]], {type:'text/javascript'})),
      URL.createObjectURL(new Blob([assets[1]], {type:'application/wasm'})));
    await videoFrameTask(codec.load({coreURL:codecURLs[0], wasmURL:codecURLs[1]}), 'Starting the bundled video engine', 30000);

    const name = `input.${file.name.match(/\.(\w+)$/)?.[1]?.toLowerCase() || 'mp4'}`;
    const mount = '/bitcrush-input';
    await codec.createDir(mount);
    const mounted = await codec.mount('WORKERFS', {blobs:[{name, data:file}]}, mount);
    const input = mounted ? `${mount}/${name}` : name;
    if (!mounted) {
      const bytes = await file.arrayBuffer();
      signal?.throwIfAborted();
      await codec.writeFile(input, new Uint8Array(bytes));
    }

    const logs = [];
    const log = ({message}) => { logs.push(message); if (logs.length > 25) logs.shift(); };
    codec.on('log', log);
    // ffmpeg -i without an output reports headers and exits. No frames are decoded.
    await codec.exec(['-hide_banner', '-i', input], 10000);
    const stream = logs.find(line => /Stream .*Video:/.test(line));
    const rate = Number(stream?.match(/([\d.]+)\s*fps/)?.[1] ?? stream?.match(/([\d.]+)\s*tbr/)?.[1]);
    const frameRate = Math.min(maxFrameRate, Math.max(minFrameRate, rate || defaultFrameRate));
    const expected = Math.ceil(duration * frameRate);
    const args = ['-i', input];
    if (scaleFilter) args.push('-vf', scaleFilter);
    progress('extracting-frames', 10, 0, expected, 'Extracting frames…');
    const extracted = await codec.exec([...args, '-vsync', '0', 'frame_%06d.png'], 300000);
    if (extracted !== 0) throw new Error('The bundled codec could not extract this video. Try installing the Video Engine or another file.');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    if (!context) throw new Error('Failed to get canvas context');
    const frames = [];
    for (let index = 0; ; index++) {
      signal?.throwIfAborted();
      const path = `frame_${String(index + 1).padStart(6, '0')}.png`;
      let bytes;
      try { bytes = await codec.readFile(path); }
      catch { signal?.throwIfAborted(); break; }
      try {
        const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
        try {
          signal?.throwIfAborted();
          context.clearRect(0, 0, width, height);
          context.drawImage(bitmap, 0, 0);
        } finally { bitmap.close(); }
        frames.push({index, timestamp:index / frameRate, imageData:context.getImageData(0, 0, width, height)});
      } catch (error) {
        if (error.name === 'RangeError' || error.message?.includes('Out of memory')) throw memoryError(width, height);
        throw error;
      }
      await codec.deleteFile(path);
      const count = frames.length;
      progress('extracting-frames', Math.min(85, 10 + Math.round(count / expected * 75)), count, expected, `Extracting frames (${count}/${expected})`);
    }
    if (!frames.length) throw new Error('No video frames were found. Try another video or install the Video Engine.');

    const total = frames.length;
    let audioBuffer = null;
    logs.length = 0;
    progress('extracting-audio', 90, total, total, 'Extracting audio…');
    codec.on('progress', ({progress:value}) => {
      const percent = Math.min(1, Math.max(0, value));
      progress('extracting-audio', 90 + Math.round(percent * 8), total, total, 'Extracting audio…');
    });
    const audio = await codec.exec(['-i', input, '-vn', '-c:a', 'libopus', '-f', 'webm', 'audio.webm'], 300000);
    if (audio === 0) {
      const bytes = await codec.readFile('audio.webm');
      audioBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    } else if (!logs.some(line => line.includes('does not contain any stream'))) {
      throw new Error('Could not extract video audio: ' + logs.slice(-6).join('\n'));
    }
    signal?.throwIfAborted();
    const preview = thumbnail(frames[0].imageData);
    progress('complete', 100, total, total, 'Video imported');
    keep = true;
    return {url, name:file.name, metadata:{width, height, duration, frameRate, frameCount:total, hasAudio:!!audioBuffer,
      format:file.type || 'video/mp4'}, frames, audioBuffer, thumbnail:preview};
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    signal?.removeEventListener('abort', abort);
    codec.terminate();
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
    for (const asset of codecURLs) URL.revokeObjectURL(asset);
    if (!keep) URL.revokeObjectURL(url);
  }
}

export async function importNativeVideo(file, options, onProgress, {fit, maxDimension, defaultFrameRate, minFrameRate, maxFrameRate}) {
  const api = window.electron, signal = options.signal;
  const progress = (phase,value,currentFrame,totalFrames,message) => onProgress?.({phase,progress:value,currentFrame,totalFrames,message});
  signal?.throwIfAborted();
  const url = URL.createObjectURL(file);
  let directory, keep = false, unsubscribe;
  const execute = async (args,timeout) => {
    if (signal?.aborted) throw new DOMException('Video import canceled','AbortError');
    const id = crypto.randomUUID(), cancel = () => api.ffmpeg.cancelNative(id).catch(() => {});
    signal?.addEventListener('abort',cancel,{once:true});
    try { const result = await api.ffmpeg.execNative(args,{id,timeout}); if (signal?.aborted) throw new DOMException('Video import canceled','AbortError'); return result; }
    finally { signal?.removeEventListener('abort',cancel); }
  };
  try {
    progress('loading',1,0,0,'Reading video…');
    directory = await api.ffmpeg.getTempDir();
    const input = `${directory}/input.${file.name.match(/\.(\w+)$/)?.[1] || 'mp4'}`;
    signal?.throwIfAborted();
    const bytes = await file.arrayBuffer();
    signal?.throwIfAborted();
    const write = await api.writeFileBinary(input,bytes);
    if (!write.success) throw new Error(write.error || 'Could not stage the video');
    // Read headers only; do not decode the whole clip just to detect its frame rate.
    const probe = await execute(['-hide_banner','-i',input],15000), text = probe.logs.join('');
    const duration = text.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
    const video = text.split(/\r?\n/).find(line => /Stream .*Video:/.test(line));
    const dimensions = video?.match(/\b(\d{2,6})x(\d{2,6})\b/);
    if (!duration || !dimensions) throw new Error(`FFmpeg could not read this video's duration or dimensions.\n${text.slice(-1800)}`);
    const seconds = +duration[1]*3600 + +duration[2]*60 + +duration[3];
    if (!(seconds > 0)) throw new Error('The video has no valid duration');
    const frameRate = Math.max(minFrameRate,Math.min(maxFrameRate,+(video.match(/([\d.]+)\s*fps/)?.[1] || defaultFrameRate)));
    const {width,height,scaleFilter} = fit(+dimensions[1],+dimensions[2],options.maxDimension || maxDimension);
    let total = Math.ceil(seconds*frameRate);
    progress('extracting-frames',10,0,total,'Extracting frames…');
    unsubscribe = api.ffmpeg.onExecProgress(({frame}) => { if (frame != null) progress('extracting-frames',Math.round(10+Math.min(frame/total,1)*75),frame,total,`Extracting frames (${frame}/${total})`); });
    const args = ['-hide_banner','-y','-i',input,'-map','0:v:0','-an'];
    if (scaleFilter) args.push('-vf',scaleFilter);
    args.push('-fps_mode','passthrough',`${directory}/frame_%06d.png`);
    const extraction = await execute(args,1800000);
    unsubscribe(); unsubscribe = null;
    if (extraction.exitCode !== 0) throw new Error(`Native FFmpeg frame extraction failed (exit ${extraction.exitCode}).\n${extraction.logs.join('').slice(-2200)}`);
    const indexed = await api.ffmpeg.readFramesDir(directory);
    if (!indexed.success || !indexed.paths.length) throw new Error(indexed.error || 'FFmpeg did not extract any video frames');
    total = indexed.paths.length;
    const frames = indexed.paths.map((filePath,index) => ({index,timestamp:index/frameRate,filePath}));
    let audioBuffer = null;
    const hasAudio = /Stream .*Audio:/.test(text);
    if (hasAudio) {
      progress('extracting-audio',90,total,total,'Extracting audio…');
      const audio = `${directory}/audio.webm`;
      const result = await execute(['-hide_banner','-y','-i',input,'-map','0:a:0','-vn','-c:a','libopus','-f','webm',audio],300000);
      if (result.exitCode !== 0) throw new Error(`FFmpeg could not extract the audio.\n${result.logs.join('').slice(-1800)}`);
      const read = await api.readFile(audio);
      if (!read.success) throw new Error(read.error || 'Could not read extracted audio');
      const bytes = new Uint8Array(read.data); audioBuffer = bytes.buffer;
    }
    signal?.throwIfAborted();
    progress('complete',100,total,total,'Video imported');
    keep = true;
    return {url,name:file.name,metadata:{width,height,duration:seconds,frameRate,frameCount:total,hasAudio,format:file.type || 'video/mp4'},frames,audioBuffer,thumbnail:null,nativeTempDir:directory};
  } finally {
    unsubscribe?.();
    if (!keep) {
      URL.revokeObjectURL(url);
      if (directory) await api.ffmpeg.cleanupTempDir(directory).catch(() => {});
    }
  }
}
