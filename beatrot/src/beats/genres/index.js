import trap from './trap.js';
import drill from './drill.js';
import boombap from './boombap.js';
import house from './house.js';
import techno from './techno.js';
import dnb from './dnb.js';
import synthwave from './synthwave.js';
import amapiano from './amapiano.js';
import reggaeton from './reggaeton.js';
import garage from './garage.js';

const list = [trap, drill, boombap, house, techno, dnb, synthwave, amapiano, reggaeton, garage];

export const GENRE_LIST = list;
export const GENRES = Object.fromEntries(list.map((g) => [g.id, g]));
