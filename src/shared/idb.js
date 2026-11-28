/*
 * src/shared/idb.js — FileSystemHandle 持久化（sidepanel 与 viewer 共用）
 *
 * 【决策】chrome.storage 只能存可 JSON 序列化的数据，存不了
 * FileSystemDirectoryHandle；但 IndexedDB 的结构化克隆可以。目录句柄落在
 * 扩展自己的 origin 下的 IndexedDB，站点脚本读不到，卸载扩展才消失。
 * 参考并重写自 josepedrodiaz/pretty-markdown-navigator 的 idb.js。
 */
(function () {
  "use strict";

  const DB_NAME = "mdv-navigator";
  const DB_VER = 1;
  const S_HANDLES = "handles";
  const S_BOOKMARKS = "bookmarks";

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(S_HANDLES)) db.createObjectStore(S_HANDLES);
        if (!db.objectStoreNames.contains(S_BOOKMARKS)) db.createObjectStore(S_BOOKMARKS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function withStore(store, mode, fn) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  function putHandle(key, value) {
    return withStore(S_HANDLES, "readwrite", (s) => s.put(value, key));
  }
  function getHandle(key) {
    return withStore(S_HANDLES, "readonly", (s) => s.get(key));
  }
  function deleteHandle(key) {
    return withStore(S_HANDLES, "readwrite", (s) => s.delete(key));
  }

  function putBookmark(id, value) {
    return withStore(S_BOOKMARKS, "readwrite", (s) => s.put(value, id));
  }
  function deleteBookmark(id) {
    return withStore(S_BOOKMARKS, "readwrite", (s) => s.delete(id));
  }
  async function getAllBookmarks() {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(S_BOOKMARKS, "readonly");
        const s = tx.objectStore(S_BOOKMARKS);
        const keysReq = s.getAllKeys();
        const valsReq = s.getAll();
        tx.oncomplete = () => {
          const keys = keysReq.result || [];
          const vals = valsReq.result || [];
          resolve(keys.map((id, i) => Object.assign({ id: id }, vals[i])));
        };
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  async function getBookmark(id) {
    return withStore(S_BOOKMARKS, "readonly", (s) => s.get(id));
  }

  window.MDV_IDB = {
    putHandle: putHandle,
    getHandle: getHandle,
    deleteHandle: deleteHandle,
    putBookmark: putBookmark,
    getBookmark: getBookmark,
    deleteBookmark: deleteBookmark,
    getAllBookmarks: getAllBookmarks,
  };
})();
