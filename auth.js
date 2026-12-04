/* Email/password authentication helpers. Load after supabaseClient.js. */
(function () {
  'use strict';

  function fieldValue(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }

  window.handleSignUp = async function handleSignUp() {
    var email = fieldValue('email-input');
    var passwordEl = document.getElementById('password-input');
    var password = passwordEl ? String(passwordEl.value || '') : '';
    if (!email || !password) {
      alert('Enter your email and password.');
      return false;
    }
    try {
      var result = await window.supabaseClient.auth.signUp({
        email: email,
        password: password,
        options: {
          emailRedirectTo: new URL('index.html', window.location.href).href
        }
      });
      if (result.error) {
        alert('Sign up failed: ' + result.error.message);
        return false;
      }
      alert('Success! Check your email to confirm your account.');
      return true;
    } catch (e) {
      alert('Sign up failed: ' + (e && e.message ? e.message : 'Network error'));
      return false;
    }
  };

  window.handleSignIn = async function handleSignIn() {
    var email = fieldValue('email-input');
    var passwordEl = document.getElementById('password-input');
    var password = passwordEl ? String(passwordEl.value || '') : '';
    if (!email || !password) {
      alert('Enter your email and password.');
      return false;
    }
    try {
      var result = await window.supabaseClient.auth.signInWithPassword({
        email: email,
        password: password
      });
      if (result.error) {
        alert('Login failed: ' + result.error.message);
        return false;
      }
      window.location.href = 'play.html';
      return true;
    } catch (e) {
      alert('Login failed: ' + (e && e.message ? e.message : 'Network error'));
      return false;
    }
  };

  /* account.js wraps this function so pending claims must be acknowledged
     before the session is destroyed and local account state is cleared. */
  window.handleSignOut = async function handleSignOut() {
    try {
      var result = await window.supabaseClient.auth.signOut();
      if (result.error) {
        alert('Logout failed: ' + result.error.message);
        return false;
      }
      window.location.href = 'index.html';
      return true;
    } catch (e) {
      alert('Logout failed: ' + (e && e.message ? e.message : 'Network error'));
      return false;
    }
  };
})();
