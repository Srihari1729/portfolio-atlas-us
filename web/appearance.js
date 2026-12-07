import {escape,svg} from './format.js';

const finishes = {
  fjord: ['Fjord', 'Marine blue, sea glass and silver'],
  malachite: ['Malachite', 'Forest green, jade and celadon'],
  sienna: ['Sienna', 'Burnt umber, terracotta and gold'],
  wisteria: ['Wisteria', 'Amethyst, lavender and opal'],
  titanium: ['Titanium', 'Gunmetal, pewter and platinum'],
  rosewood: ['Rosewood', 'Oxblood, rose and blush'],
  nocturne: ['Nocturne', 'Midnight, ultramarine and periwinkle'],
  sandstone: ['Sandstone', 'Ochre, wheat and champagne'],
  atlas: ['Atlas', 'Charcoal and sage'],
  glacier: ['Glacier', 'Midnight slate and ice blue'],
  copper: ['Copper', 'Auburn and burnished copper'],
  iris: ['Iris', 'Indigo and violet'],
  lagoon: ['Lagoon', 'Deep teal and sea green'],
  graphite: ['Graphite', 'Graphite and smoke'],
  parchment: ['Parchment', 'Warm ochre and ivory'],
  cobalt: ['Cobalt', 'Navy and cobalt blue'],
  exchange: ['Exchange', 'Ink and brass'],
  porcelain: ['Porcelain', 'Cool white and blue grey'],
};

const modes = {system:'System',light:'Light',dark:'Dark'};
const finishSummary = key => finishes[key][0]+' · '+Object.keys(finishes).length+' options';
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const resolvedMode = preference => preference === 'system' ? (systemDark.matches ? 'dark' : 'light') : preference;

export function initialAppearance(stored) {
  const savedMode = stored('theme','system');
  const savedFinish = stored('palette','fjord');
  const themeMode = Object.hasOwn(modes,savedMode) ? savedMode : 'system';
  return {
    themeMode,
    theme:resolvedMode(themeMode),
    palette:Object.hasOwn(finishes,savedFinish) ? savedFinish : 'fjord',
  };
}

function picker(state) {
  const modeButtons = Object.entries(modes).map(([key,label]) =>
    '<label class="mode-choice"><input type="radio" name="atlas-color-mode" value="'+key+'"'+
    (state.themeMode===key?' checked':'')+'><span>'+label+'</span></label>').join('');
  const finishButtons = Object.entries(finishes).map(([key,[name,description]]) =>
    '<label class="finish-option" data-finish="'+key+'"><input type="radio" name="atlas-finish" value="'+key+'"'+
    (state.palette===key?' checked':'')+'><span class="finish-content">'+
    '<span class="finish-swatch" aria-hidden="true"></span>'+
    '<span class="finish-caption"><b>'+escape(name)+'</b><i class="finish-indicator" aria-hidden="true">'+svg('Check',12)+'</i></span>'+
    '<span class="sr-only">'+escape(description)+'</span></span></label>').join('');
  return '<div class="appearance-chrome"><header class="appearance-head"><h2 id="appearance-title">Appearance</h2>'+
    '<button class="icon" data-action="close-appearance" aria-label="Close appearance">'+svg('X',18)+'</button></header>'+
    '<fieldset class="appearance-modes"><legend>Color mode</legend><div class="mode-segment">'+modeButtons+'</div></fieldset></div>'+
    '<div class="appearance-finishes"><fieldset class="finish-field"><legend><span>Gradient finish</span>'+
    '<small class="finish-current">'+escape(finishSummary(state.palette))+'</small></legend>'+
    '<div class="finish-grid">'+finishButtons+'</div></fieldset></div>';
}

export function connectAppearance(dialog,state,persist,redraw) {
  const root = document.documentElement;
  let opener;
  let pendingChartRedraw = false;
  function apply() {
    state.theme = resolvedMode(state.themeMode);
    root.dataset.theme = state.theme;
    root.dataset.palette = state.palette;
  }
  function update() {
    apply();
    // CSS surfaces preview immediately. Repaint the charts once when the gallery closes.
    if (dialog.open) pendingChartRedraw = true;
    else redraw();
  }
  apply();
  systemDark.addEventListener('change',() => {
    if (state.themeMode !== 'system') return;
    update();
  });
  dialog.addEventListener('change',event => {
    const radio = event.target;
    if (radio.name === 'atlas-finish' && Object.hasOwn(finishes,radio.value)) {
      state.palette = radio.value;
      dialog.querySelector('.finish-current').textContent = finishSummary(state.palette);
      persist('palette',radio.value);
    } else if (radio.name === 'atlas-color-mode' && Object.hasOwn(modes,radio.value)) {
      state.themeMode = radio.value;
      persist('theme',radio.value);
    } else {
      return;
    }
    update();
  });
  dialog.addEventListener('close',() => {
    if (pendingChartRedraw) {
      pendingChartRedraw = false;
      redraw();
    }
    const target = opener?.isConnected ? opener : document.querySelector('[data-action="appearance"]');
    target?.focus({preventScroll:true});
  });
  return () => {
    const active = document.activeElement;
    opener = active?.matches('[data-action="appearance"]') ? active : document.querySelector('[data-action="appearance"]');
    dialog.innerHTML = picker(state);
    dialog.showModal();
    dialog.querySelector('input[name="atlas-color-mode"]:checked')?.focus({preventScroll:true});
  };
}
