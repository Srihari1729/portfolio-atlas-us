import {initialAppearance} from './appearance.js';
import {stored} from './preferences.js';

const {theme, palette} = initialAppearance(stored);
document.documentElement.dataset.theme = theme;
document.documentElement.dataset.palette = palette;
