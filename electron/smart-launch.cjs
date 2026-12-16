// Only games with a known Steam launch flag get an automatic shortcut.
// Always let the client handle ownership, updates and first-run prompts.
const shortcuts = new Map([
  ['1091500', '--launcher-skip'], // Cyberpunk 2077
  ['292030', '--launcher-skip'],  // The Witcher 3 (REDlauncher)
  ['1086940', '--skip-launcher'], // Baldur's Gate 3 (Larian launcher)
]);

function shortcutFor(game) {
  return game.system === 'steam' ? shortcuts.get(game.appId) : undefined;
}

function steamArguments(value = '') {
  // Plain flags and simple values only. No shell, paths, protocol delimiters,
  // client commands, percent escapes or executable substitution.
  if (typeof value !== 'string' || value.length > 200 ||
      !/^[ a-zA-Z0-9._+=-]*$/.test(value) || (value.trim() && !/^[+-]/.test(value.trim()))) {
    throw Error('Start with - or + and use letters, numbers, spaces, dots, underscores or = (200 characters max).');
  }
  return value.trim().replace(/ +/g, ' ');
}

function launchPlan(game, settings, url) {
  const show = settings.launcherMode === 'show';
  const skip = !show && shortcutFor(game);
  const extra = game.system === 'steam' ? steamArguments(settings.steamArgs) : '';
  const args = [skip && !extra.split(' ').includes(skip) && skip, extra].filter(Boolean).join(' ');
  return {
    url: args ? 'steam://run/' + game.appId + '//' + encodeURIComponent(args) + '/' : url,
    show, mouse: settings.launcherMouse !== false, borderless: settings.borderless === true,
    display: settings.pcDisplay ?? null,
  };
}

module.exports = { launchPlan, shortcutFor, steamArguments };
