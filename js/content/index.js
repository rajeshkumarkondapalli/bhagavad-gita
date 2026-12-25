import hindu from './hindu.js';
import daily from './daily.js';
import christian from './christian.js';
import sikh from './sikh.js';
import muslim from './muslim.js';
import { buddhist, jain, jewish, parsi } from './others.js';
export { default as VERSES } from './verses.js';
export const CONTENT = { ...hindu, ...daily, ...christian, ...sikh, ...muslim, ...buddhist, ...jain, ...jewish, ...parsi };
