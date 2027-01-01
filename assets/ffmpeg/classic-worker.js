/**
 * Classic Worker: loads UMD ffmpeg-core via importScripts.
 */
/* eslint-disable no-undef */
"use strict";

var ffmpeg;

var FFMessageType = {
  LOAD: "LOAD",
  EXEC: "EXEC",
  WRITE_FILE: "WRITE_FILE",
  READ_FILE: "READ_FILE",
  DELETE_FILE: "DELETE_FILE",
  RENAME: "RENAME",
  CREATE_DIR: "CREATE_DIR",
  LIST_DIR: "LIST_DIR",
  DELETE_DIR: "DELETE_DIR",
  ERROR: "ERROR",
  LOG: "LOG",
  PROGRESS: "PROGRESS",
  MOUNT: "MOUNT",
  UNMOUNT: "UNMOUNT",
};

function installCoreFactory(coreURL, wasmURL, workerURL, coreScript) {
  if (coreScript) {
    try {
      // Fallback: inject core script fetched by main thread when importScripts fails
      // eslint-disable-next-line no-eval
      eval(coreScript);
    } catch (e) {
      throw new Error(
        "failed to import ffmpeg-core.js (eval): " + (e && e.message ? e.message : e)
      );
    }
  } else {
    if (!coreURL) {
      throw new Error("failed to import ffmpeg-core.js: missing coreURL");
    }
    if (String(coreURL).indexOf("blob:") === 0) {
      throw new Error(
        "failed to import ffmpeg-core.js: Worker does not support blob URLs, please update and reload the extension"
      );
    }
    try {
      importScripts(coreURL);
    } catch (e) {
      throw new Error(
        "failed to import ffmpeg-core.js: " + (e && e.message ? e.message : e)
      );
    }
  }

  var factory = self.createFFmpegCore;
  if (typeof factory !== "function") {
    throw new Error("failed to import ffmpeg-core.js");
  }

  var mainRef =
    coreURL ||
    "chrome-extension://local/#" +
      btoa(JSON.stringify({ wasmURL: wasmURL, workerURL: workerURL }));

  return factory({
    mainScriptUrlOrBlob:
      mainRef + "#" + btoa(JSON.stringify({ wasmURL: wasmURL, workerURL: workerURL })),
  });
}

function load(_data) {
  var first = !ffmpeg;
  var coreURL = _data.coreURL;
  var coreScript = _data.coreScript;
  var wasmURL =
    _data.wasmURL ||
    (coreURL ? coreURL.replace(/\.js$/i, ".wasm") : "");
  var workerURL =
    _data.workerURL ||
    (coreURL ? coreURL.replace(/\.js$/i, ".worker.js") : "");

  return installCoreFactory(coreURL, wasmURL, workerURL, coreScript).then(function (core) {
    ffmpeg = core;
    ffmpeg.setLogger(function (data) {
      self.postMessage({ type: FFMessageType.LOG, data: data });
    });
    ffmpeg.setProgress(function (data) {
      self.postMessage({ type: FFMessageType.PROGRESS, data: data });
    });
    return first;
  });
}

function exec(_data) {
  ffmpeg.setTimeout(_data.timeout != null ? _data.timeout : -1);
  ffmpeg.exec.apply(ffmpeg, _data.args);
  var ret = ffmpeg.ret;
  ffmpeg.reset();
  return ret;
}

function writeFile(_data) {
  ffmpeg.FS.writeFile(_data.path, _data.data);
  return true;
}

function readFile(_data) {
  return ffmpeg.FS.readFile(_data.path, { encoding: _data.encoding });
}

self.onmessage = function (ev) {
  var msg = ev.data;
  var id = msg.id;
  var type = msg.type;
  var payload = msg.data;
  var trans = [];
  var result;

  if (type !== FFMessageType.LOAD && !ffmpeg) {
    self.postMessage({
      id: id,
      type: FFMessageType.ERROR,
      data: "Error: ffmpeg is not loaded, call `await ffmpeg.load()` first",
    });
    return;
  }

  var done = function (data) {
    if (data instanceof Uint8Array) {
      trans.push(data.buffer);
    }
    self.postMessage({ id: id, type: type, data: data }, trans);
  };

  var fail = function (e) {
    self.postMessage({
      id: id,
      type: FFMessageType.ERROR,
      data: String(e),
    });
  };

  try {
    if (type === FFMessageType.LOAD) {
      load(payload).then(done, fail);
      return;
    }
    switch (type) {
      case FFMessageType.EXEC:
        result = exec(payload);
        break;
      case FFMessageType.WRITE_FILE:
        result = writeFile(payload);
        break;
      case FFMessageType.READ_FILE:
        result = readFile(payload);
        break;
      default:
        throw new Error("unknown message type");
    }
    done(result);
  } catch (e) {
    fail(e);
  }
};
