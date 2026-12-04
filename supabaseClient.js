/* Supabase browser client.
   This publishable key is intentionally public. Security comes from RLS,
   column grants, and the SECURITY DEFINER RPC -- never put a service-role key here. */
(function () {
  'use strict';
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    throw new Error('Supabase JS did not load. Check the pinned CDN script before supabaseClient.js.');
  }

  const SUPABASE_URL = 'https://iuvkbvfgrpxcjunizlde.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_mUAmcG1Bwv9KctqTcfLdqw_W0fbmX6S';

  window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'capycoins-auth'
    }
  });
})();
