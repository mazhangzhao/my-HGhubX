// Web 预览用 Tauri 窗口 API 安全 stub：浏览器环境没有 __TAURI_INTERNALS__，
// 原版 getCurrentWindow() 会直接抛错。这里返回一个空实现窗口对象，
// 所有方法返回可解析的 Promise / 默认值，仅用于本地预览界面壳，不影响 Tauri 打包。
const noop = () => Promise.resolve();
const falsePromise = () => Promise.resolve(false);

function emptyUnlisten(): () => void {
  return () => {};
}

const webWindow = {
  label: "main",
  scaleFactor: Promise.resolve(1),
  innerPosition: Promise.resolve({ x: 0, y: 0 }),
  outerPosition: Promise.resolve({ x: 0, y: 0 }),
  innerSize: Promise.resolve({ width: 0, height: 0 }),
  outerSize: Promise.resolve({ width: 0, height: 0 }),
  isMaximized: falsePromise,
  isMinimized: falsePromise,
  isFullscreen: falsePromise,
  isAlwaysOnTop: falsePromise,
  isDecorated: Promise.resolve(true),
  isResizable: Promise.resolve(true),
  isVisible: Promise.resolve(true),
  close: noop,
  closeWindow: noop,
  minimize: noop,
  maximize: noop,
  unmaximize: noop,
  toggleMaximize: noop,
  unminimize: noop,
  show: noop,
  hide: noop,
  setFocus: noop,
  setAlwaysOnTop: noop,
  setResizable: noop,
  setDecorations: noop,
  setFullscreen: noop,
  setTitle: noop,
  startResizeDragging: noop,
  onMoved: () => Promise.resolve(emptyUnlisten()),
  onResized: () => Promise.resolve(emptyUnlisten()),
  onCloseRequested: () => Promise.resolve(emptyUnlisten()),
  onFocusChanged: () => Promise.resolve(emptyUnlisten()),
  onFocus: () => Promise.resolve(emptyUnlisten()),
  onBlur: () => Promise.resolve(emptyUnlisten()),
  onScaleFactorChanged: () => Promise.resolve(emptyUnlisten()),
  onThemeChanged: () => Promise.resolve(emptyUnlisten()),
};

export function getCurrentWindow() {
  return webWindow;
}

export function getWindow(_label: string) {
  return webWindow;
}

export const WebviewWindow = function () {
  return webWindow;
};

export default {
  getCurrentWindow,
  getWindow,
  WebviewWindow,
};
