const offline = document.querySelector('#atlas-data');
if (location.hash.startsWith('#key=')) {
  sessionStorage.setItem('atlas-session', location.hash.slice(5));
  history.replaceState(null, '', location.pathname + '#heatmaps');
}
try {
  if (offline) {
    document.documentElement.dataset.account = offline.dataset.account;
  } else {
    const response = await fetch('/api/state', {headers: {'X-Atlas-Session': sessionStorage.getItem('atlas-session') || ''}});
    if (!response.ok) throw Error('Reopen the private launch link printed in the terminal.');
    const state = await response.json();
    document.documentElement.dataset.account = state.account_key;
    window.atlasStartState = state;
  }
  await import('./theme-seed.js');
  await import('./app.js');
} catch (error) {
  document.querySelector('#main').textContent = error.message || 'Open the dashboard from its launcher.';
}
