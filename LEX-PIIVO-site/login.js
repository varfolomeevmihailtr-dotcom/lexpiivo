(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const message = text => { $('status').textContent = text; };
  if (!window.supabase) {
    message('Не удалось загрузить форму входа. Обнови страницу.');
    return;
  }

  const sb = window.supabase.createClient(
    'https://mcmzwkomuwzjkvggicyf.supabase.co',
    'sb_publishable_bYnfQgWXe_6YeqU_v8CktQ_mY09szxO',
    { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
  );
  const redirectTo = location.origin + location.pathname;
  let mode = 'login';
  let recoveryUser = null;
  let busy = false;
  let sessionVersion = 0;

  function show(next) {
    mode = next;
    const signup = mode === 'signup';
    const signed = mode === 'signed';
    const reset = mode === 'reset';
    const request = mode === 'request';
    $('authForm').hidden = signed;
    $('signed').hidden = !signed;
    $('actions').hidden = signed || reset;
    $('registration').hidden = !signup;
    $('nickname').required = signup;
    $('emailLabel').hidden = reset;
    $('email').disabled = reset;
    $('passwordLabel').hidden = request;
    $('password').disabled = request;
    $('password').autocomplete = signup || reset ? 'new-password' : 'current-password';
    $('password').minLength = signup || reset ? 8 : 0;
    $('passwordText').textContent = reset ? 'Новый пароль' : 'Пароль';
    $('submit').textContent = {
      login: 'Войти', signup: 'Зарегистрироваться',
      request: 'Отправить ссылку', reset: 'Сохранить пароль'
    }[mode] || 'Войти';
    $('switch').textContent = mode === 'login' ? 'Зарегистрироваться' : 'Вернуться ко входу';
    $('forgot').hidden = request;

    if (signup) document.dispatchEvent(new Event('lex-registration-open'));
  }

  function setBusy(value) {
    busy = value;
    for (const id of ['submit', 'switch', 'forgot', 'logout']) $(id).disabled = value;
  }

  function goToLogin(text) {
    $('password').value = '';
    show('login');
    message(text);
  }

  $('switch').onclick = () => {
    if (busy) return;
    if (mode === 'login') {
      $('password').value = '';
      show('signup');
      message('');
    } else {
      goToLogin('');
    }
  };

  $('forgot').onclick = () => {
    if (busy) return;
    $('password').value = '';
    show('request');
    message('Введи почту, которая привязана к аккаунту.');
    $('email').focus();
  };

  $('authForm').onsubmit = async event => {
    event.preventDefault();
    if (busy || $('authForm').hidden) return;
    const action = mode;
    const email = $('email').value.trim();
    const password = $('password').value;
    setBusy(true);
    message('Проверяем данные…');
    const slow = setTimeout(() => {
      message('Сервер долго отвечает. Дождись результата этой попытки.');
    }, 18000);

    try {
      if (action === 'request') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        goToLogin('Если эта почта привязана к аккаунту, на неё придёт ссылка для восстановления.');
        return;
      }

      if (action === 'reset') {
        const expectedUser = recoveryUser;
        const { data: { user }, error } = await sb.auth.getUser();
        if (error || !expectedUser || user?.id !== expectedUser || recoveryUser !== expectedUser) {
          recoveryUser = null;
          goToLogin('Ссылка больше не действует. Запроси новую через «Забыли пароль?».');
          return;
        }
        const { error: updateError } = await sb.auth.updateUser({ password });
        if (updateError) throw updateError;
        recoveryUser = null;
        location.replace('./#home');
        return;
      }

      if (action === 'signup') {
        const playerId = $('selectedGamePlayerId')?.value;
        if (!playerId) {
          message('Сначала выбери свой игровой ник из списка.');
          return;
        }
        const { data: registered, error: checkError } = await sb.rpc(
          'is_game_player_registered', { p_game_player_id: playerId }
        ).abortSignal(AbortSignal.timeout(10000));
        if (checkError) throw checkError;
        if (registered) {
          goToLogin('Этот игровой аккаунт уже зарегистрирован или его привязка ожидает проверки. Войди с почтой и паролем, восстанови пароль или обратись к R4/R5.');
          return;
        }

        const { data, error } = await sb.auth.signUp({
          email, password, options: {
            data: { nickname: $('nickname').value.trim(), game_player_id: playerId },
            emailRedirectTo: redirectTo
          }
        });
        if (error) throw error;
        if (!data.session) {
          goToLogin('Проверь почту для подтверждения регистрации или войди, если аккаунт уже создан.');
          return;
        }
      } else {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (!data.session) {
          message('Не удалось открыть сессию. Попробуй войти ещё раз.');
          return;
        }
      }
      location.replace('./#home');
    } catch (error) {
      if (action === 'signup' && (error.code === 'user_already_exists' || error.code === '23505')) {
        goToLogin('Аккаунт уже существует. Войди с почтой и паролем или восстанови пароль.');
      } else if (action === 'login' && error.code === 'invalid_credentials') {
        message('Проверь почту и пароль. Если пароль потерян, нажми «Забыли пароль?».');
      } else if (error.code === 'email_not_confirmed') {
        message('Сначала подтверди почту по письму о регистрации.');
      } else if (action === 'request') {
        message('Не удалось запросить ссылку. Попробуй позже или обратись к R4/R5.');
      } else if (action === 'reset') {
        message('Не удалось сохранить пароль. Проверь требования к паролю или запроси новую ссылку.');
      } else {
        message(action === 'signup'
          ? 'Не удалось завершить регистрацию. Если аккаунт уже существует, войди или восстанови пароль.'
          : 'Не удалось войти. Попробуй ещё раз.');
      }
    } finally {
      clearTimeout(slow);
      setBusy(false);
    }
  };

  $('logout').onclick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await sb.auth.signOut({ scope: 'local' });
      if (error) throw error;
      goToLogin('Вы вышли.');
    } catch {
      message('Не удалось выйти. Попробуй ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  async function showSession(version) {
    try {
      const { data: { user }, error } = await sb.auth.getUser();
      if (version !== sessionVersion || recoveryUser) return;
      if (error || !user) {
        goToLogin('Не удалось подтвердить сессию. Войди с почтой и паролем.');
        return;
      }
      $('welcome').textContent = 'Вы уже вошли в аккаунт.';
      show('signed');
      message('');
      const { data: account } = await sb.from('clan_accounts')
        .select('nickname,role').eq('user_id', user.id).maybeSingle();
      if (version === sessionVersion && mode === 'signed' && account) {
        $('welcome').textContent = 'Вы вошли как ' + account.nickname + ' · ' + account.role;
      }
    } catch {
      if (version === sessionVersion && !recoveryUser && mode !== 'signed') {
        goToLogin('Не удалось проверить сессию. Попробуй войти ещё раз.');
      }
    }
  }

  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session?.user) {
      sessionVersion++;
      recoveryUser = session.user.id;
      $('password').value = '';
      show('reset');
      message('Придумай новый пароль для существующего аккаунта.');
      return;
    }

    if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
      sessionVersion++;
      const recovering = !!recoveryUser;
      recoveryUser = null;
      const linkError = new URLSearchParams(location.hash.slice(1)).has('error');
      goToLogin(recovering || linkError
        ? 'Ссылка или сессия больше не действует. Войди или запроси новую ссылку.'
        : event === 'SIGNED_OUT' ? 'Войди с почтой и паролем.' : '');
      return;
    }

    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
      if (event === 'SIGNED_IN' && busy && !recoveryUser) return;
      if (recoveryUser && session?.user?.id === recoveryUser) return;
      recoveryUser = null;
      const version = ++sessionVersion;
      setTimeout(() => showSession(version), 0);
    }
  });
})();
