// 받은 의견 읽기 (PLAN 19) — 운영자만. firestore.rules 가 admins/{uid} 문서가 있는 계정에만 feedback 을 읽게 한다.
// 로그인은 firebase-sync 가 맡고, 여기는 로그인된 뒤에만 불린다.
import { getApp } from 'firebase/app';
import { getFirestore, collection, doc, query, where, orderBy, limit, onSnapshot, deleteDoc, setDoc, writeBatch, type Timestamp, type DocumentData } from 'firebase/firestore';

export type Note = { id: string; text: string; page: string; title: string; dev: string; at: number; read: boolean; raw: DocumentData };
const db = () => getFirestore(getApp());
const col = () => collection(db(), 'feedback');

// 링크가 든 글은 대개 광고라 따로 모으고 새 의견 수에도 넣지 않는다
export const isAd = (t: string) => /https?:\/\/|www\./i.test(t);

export function watchNew(cb: (n: number) => void) {
  return onSnapshot(query(col(), where('read', '==', false), limit(100)), (s) => cb(s.docs.filter((d) => !isAd(d.data().text)).length), () => {});
}
export function watchAll(cb: (list: Note[]) => void, fail: (code: string) => void) {
  return onSnapshot(query(col(), orderBy('at', 'desc'), limit(300)), (s) => cb(s.docs.map((d) => {
    const x = d.data();
    return { id: d.id, text: x.text, page: x.page, title: x.title, dev: x.dev, read: x.read, at: (x.at as Timestamp)?.toMillis() ?? Date.now(), raw: x };
  })), (e) => fail(e.code));
}
export function markRead(ids: string[]) {
  const b = writeBatch(db());
  for (const id of ids) b.update(doc(col(), id), { read: true });
  return b.commit();
}
export const remove = (id: string) => deleteDoc(doc(col(), id));
export const restore = (n: Note) => setDoc(doc(col(), n.id), { ...n.raw, read: true });
