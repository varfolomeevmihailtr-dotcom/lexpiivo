const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = name => readFileSync(join(__dirname, '../LEX-PIIVO-site', name), 'utf8');
const ok = data => ({ data, error: null });
const bad = code => ({ data: null, error: { code } });
const user = { id: 'existing-account' };
const session = { user };

function loginPage({ verifiedUser = user, registered = false, auth = {}, hash = '' } = {}) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', focus() {} });
    return elements.get(id);
  };
  element('authForm').hidden = true;
  const calls = [];
  const redirects = [];
  let onAuth;
  const track = (name, response) => async (...args) => {
    calls.push([name, ...args]);
    return auth[name] ? auth[name](...args) : response;
  };
  const sb = {
    auth: {
      onAuthStateChange: fn => { onAuth = fn; },
      getUser: track('getUser', ok({ user: verifiedUser })),
      signInWithPassword: track('signIn', ok({ session })),
      signUp: track('signUp', ok({ session })),
      resetPasswordForEmail: track('requestReset', ok({})),
      updateUser: track('updateUser', ok({ user })),
    },
    rpc(name, args) {
      calls.push([name, args]);
      return { abortSignal: async () => ok(registered) };
    },
    from(table) {
      calls.push(['read', table]);
      return { select: () => ({ eq: (field, id) => {
        calls.push(['filter', field, id]);
        return { maybeSingle: async () => ok({ nickname: 'Игрок', role: 'r4' }) };
      } }) };
    }
  };
  vm.runInNewContext(source('login.js'), {
    window: { supabase: { createClient: (_url, _key, options) => {
      assert.equal(options.auth.persistSession, true);
      assert.equal(options.auth.autoRefreshToken, true);
      return sb;
    } } },
    document: { getElementById: element, dispatchEvent() {} },
    location: {
      origin: 'https://example.test', pathname: '/LEX-PIIVO-site/login.html',
      hash, replace: value => redirects.push(value)
    },
    setTimeout, clearTimeout, Event, AbortSignal, URLSearchParams
  });
  return {
    element, calls, redirects, emit: (...args) => onAuth(...args),
    submit: () => element('authForm').onsubmit({ preventDefault() {} })
  };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('returning browser restores the existing account and its role', async () => {
  const page = loginPage();
  page.emit('INITIAL_SESSION', session);
  await tick();
  assert.equal(page.element('signed').hidden, false);
  assert.match(page.element('welcome').textContent, /r4/);
  assert.deepEqual(page.calls, [
    ['getUser'], ['read', 'clan_accounts'], ['filter', 'user_id', user.id]
  ]);
});

test('new device signs in with existing email and password without registration', async () => {
  const page = loginPage();
  page.emit('INITIAL_SESSION', null);
  page.element('email').value = 'member@example.test';
  page.element('password').value = 'old-pass';
  await page.submit();
  assert.equal(page.calls.length, 1);
  assert.equal(page.calls[0][0], 'signIn');
  assert.equal(page.calls[0][1].email, 'member@example.test');
  assert.equal(page.calls[0][1].password, 'old-pass');
  assert.equal(page.element('password').minLength, 0);
  assert.deepEqual(page.redirects, ['./#home']);
});

test('expired or unverified session returns to login and reads no account', async () => {
  const page = loginPage({
    auth: { getUser: async () => ({ data: { user: null }, error: { code: 'session_expired' } }) }
  });
  page.emit('INITIAL_SESSION', session);
  await tick();
  assert.equal(page.element('signed').hidden, true);
  assert.equal(page.element('submit').textContent, 'Войти');
  assert.deepEqual(page.calls, [['getUser']]);
});

test('an occupied game identity returns to login without creating a user', async () => {
  const page = loginPage({ registered: true });
  page.emit('INITIAL_SESSION', null);
  page.element('switch').onclick();
  page.element('selectedGamePlayerId').value = 'registered-player';
  await page.submit();
  assert.deepEqual(page.calls.map(([name]) => name), ['is_game_player_registered']);
  assert.equal(page.element('registration').hidden, true);
  assert.equal(page.element('submit').textContent, 'Войти');
  assert.equal(page.element('forgot').hidden, false);
});

test('a concurrent registration conflict keeps the user out of the account', async () => {
  const page = loginPage({ auth: { signUp: async () => bad('23505') } });
  page.emit('INITIAL_SESSION', null);
  page.element('switch').onclick();
  page.element('selectedGamePlayerId').value = 'player';
  await page.submit();
  assert.deepEqual(page.calls.map(([name]) => name), ['is_game_player_registered', 'signUp']);
  assert.equal(page.element('submit').textContent, 'Войти');
  assert.deepEqual(page.redirects, []);
});

test('a known nickname and incorrect credentials cannot open an account', async () => {
  const page = loginPage({ auth: { signIn: async () => bad('invalid_credentials') } });
  page.emit('INITIAL_SESSION', null);
  page.element('nickname').value = 'Игрок';
  await page.submit();
  assert.deepEqual(page.calls.map(([name]) => name), ['signIn']);
  assert.equal('nickname' in page.calls[0][1], false);
  assert.equal(page.element('signed').hidden, true);
  assert.deepEqual(page.redirects, []);
});

test('recovery sends an email request and updates only the verified existing user', async () => {
  const page = loginPage();
  page.emit('INITIAL_SESSION', null);
  page.element('forgot').onclick();
  page.element('email').value = 'member@example.test';
  await page.submit();
  assert.equal(page.calls[0][0], 'requestReset');
  assert.equal(page.calls[0][2].redirectTo, 'https://example.test/LEX-PIIVO-site/login.html');
  assert.deepEqual(page.redirects, []);
  page.emit('PASSWORD_RECOVERY', session);
  page.emit('INITIAL_SESSION', session);
  assert.equal(page.element('submit').textContent, 'Сохранить пароль');
  page.element('password').value = 'new-password';
  await page.submit();
  assert.deepEqual(page.calls.map(([name]) => name), ['requestReset', 'getUser', 'updateUser']);
  assert.deepEqual(page.redirects, ['./#home']);
});

test('a URL marker alone does not enable password reset', () => {
  const page = loginPage({ hash: '#type=recovery' });
  page.emit('INITIAL_SESSION', null);
  assert.equal(page.element('submit').textContent, 'Войти');
  assert.deepEqual(page.calls, []);
});

test('expired recovery or a different authenticated user cannot change a password', async () => {
  for (const verifiedUser of [null, { id: 'other-user' }]) {
    const page = loginPage({ verifiedUser });
    page.emit('PASSWORD_RECOVERY', session);
    page.element('password').value = 'new-password';
    await page.submit();
    assert.deepEqual(page.calls, [['getUser']]);
    assert.deepEqual(page.redirects, []);
    assert.equal(page.element('submit').textContent, 'Войти');
  }
});

test('the main site uses local guest progress after a missing session', async () => {
  const window = { addEventListener() {}, supabase: { createClient: () => ({ auth: {
    getUser: async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError' } }),
    onAuthStateChange() {}
  } }) } };
  vm.runInNewContext(source('cloud.js'), { window, document: { addEventListener() {} }, clearTimeout });
  await tick();
  assert.equal(window.LEX_CLOUD.lastLoad.kind, 'guest');
  assert.equal(window.LEX_CLOUD.userId, null);
});
