let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('kajer-desk-scans', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('documents', { keyPath: 'id' });
      request.result.createObjectStore('shares', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function transact(storeName, mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const saveScan = record => transact('documents', 'readwrite', store => store.put(record));
export const getScans = () => transact('documents', 'readonly', store => store.getAll());
export const deleteScan = id => transact('documents', 'readwrite', store => store.delete(id));
export const saveShare = record => transact('shares', 'readwrite', store => store.put(record));
export const getShare = id => transact('shares', 'readonly', store => store.get(id));
export const deleteShare = id => transact('shares', 'readwrite', store => store.delete(id));
