// 로그인·기기 간 동기화(PLAN 13)용 Firebase 웹 앱 설정.
// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹) 의 firebaseConfig 값을 그대로 넣는다. 이 값은 브라우저에 공개되는 식별자라 비밀이 아니고,
// 실제 보호는 Firestore 보안 규칙(firestore.rules: 자기 uid 문서만 읽고 쓰기)이 맡는다.
// null 이면 로그인 기능이 통째로 숨고, 사이트는 지금처럼 이 기기(localStorage)에만 저장한다.
export const FIREBASE_CONFIG: null | {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;   // Google 애널리틱스(PLAN 13-7). 없으면 방문 통계가 꺼진다
} = {
  apiKey: 'AIzaSyDZBnmtA3sNf_wem8LQJqkJ6RsAazCQ2x4',
  authDomain: 'ageshelf-3b316.firebaseapp.com',
  projectId: 'ageshelf-3b316',
  storageBucket: 'ageshelf-3b316.firebasestorage.app',
  messagingSenderId: '383048966334',
  appId: '1:383048966334:web:66ab61026f01fbe3767eef',
  measurementId: 'G-Z2GB0NDGP0',
};
