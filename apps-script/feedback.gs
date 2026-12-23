// 의견 보내기 → 메일 (PLAN 19). script.google.com 의 프로젝트에 붙여 넣고 웹 앱으로 배포한다.
// 받는 사람은 언제나 이 스크립트의 주인 한 명이다. 주소를 코드나 응답에 적지 않고, 요청에서 받지도 않는다.
// 권한은 appsscript.json 의 두 가지(메일 보내기, 내 주소 알기)뿐이라 메일함을 읽을 수 없다.
var DAY_MAX = 50;   // 하루에 보낼 메일 수. 개인 계정 한도는 하루 100명
var SITE = 'https://boboseong.github.io/AgeShelf';

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return reply('bad'); }
  if (!body || typeof body.text !== 'string') return reply('bad');
  var text = body.text.trim();
  if (text.length < 2 || text.length > 1000) return reply('bad');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return reply('busy');
  try {
    var props = PropertiesService.getScriptProperties();
    var day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    var n = props.getProperty('day') === day ? Number(props.getProperty('n')) || 0 : 0;
    if (n >= DAY_MAX) return reply('full');
    var page = line(body.page, 200);
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      name: '아이의 서재',
      subject: '[아이의 서재 의견] ' + shorten(line(text, 1000), 40),
      body: text + '\n\n──────────\n'
        + '페이지: ' + line(body.title, 120) + '\n'
        + (/^\/(?!\/)/.test(page) ? SITE + page + '\n' : '')
        + '기기: ' + line(body.dev, 20)
        + (n + 1 === DAY_MAX ? '\n\n오늘 받을 수 있는 ' + DAY_MAX + '개가 다 찼습니다. 내일 다시 받습니다.' : ''),
    });
    props.setProperties({ day: day, n: String(n + 1) });
    return reply('ok');
  } finally {
    lock.releaseLock();
  }
}

function line(v, max) { return (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max); }
function shorten(s, max) { return s.length > max ? s.slice(0, max - 1) + '…' : s; }
function reply(result) { return ContentService.createTextOutput(JSON.stringify({ result: result })).setMimeType(ContentService.MimeType.JSON); }

// 편집기에서 한 번 실행하면 권한을 묻고 시험 메일을 보낸다
function test() {
  Logger.log(doPost({ postData: { contents: JSON.stringify({ text: '시험 메일입니다. 이 메일이 보이면 잘 연결된 것입니다.', page: '/about', title: '사이트 소개', dev: 'PC' }) } }).getContent());
}
