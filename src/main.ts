import '@fontsource-variable/archivo/wdth.css';
import './ui/style.css';
import { Game } from './game';
import type { Level } from './football/config';
import { defaultFootball, type Drill } from './football/match';
import type { Mode } from './gameplay/match';
import { WEATHERS, type WeatherName } from './rendering/environment';
import { sureTaps } from './ui/dom';

const view = document.getElementById('view')!;
const ui = document.getElementById('ui')!;
const query = new URLSearchParams(location.search);

const fail = (message: string) => {
  const p = document.createElement('div');
  p.className = 'fatal';
  p.innerHTML = '<h1>The game could not start</h1><p></p>';
  p.querySelector('p')!.textContent = message;
  ui.append(p);
};

if (!document.createElement('canvas').getContext('webgl2')) fail('This browser has no WebGL 2. Turn on hardware acceleration or use a current version of Chrome, Edge, Firefox or Safari.');
else {
  sureTaps();
  const game = new Game(view, ui);
  const quality = query.get('quality');
  if (quality) game.settings.quality = quality as typeof game.settings.quality;
  const weather = query.get('weather');
  if (weather && weather in WEATHERS) game.settings.weather = weather as WeatherName;
  // Development only: lets automated tests reach in without a public global in normal play.
  if (query.has('debug')) (window as unknown as { game: Game }).game = game;
  game
    .start()
    .then(() => {
      const mode = query.get('mode') as Mode | null;
      if (mode) game.startMatch({ mode, difficulty: 'professional', home: 0, first: 0, suddenOnly: false, rounds: 5, assist: 0, seed: Number(query.get('seed') ?? 1), replays: !query.has('noreplay'), intro: !query.has('nointro'), shotTiming: query.get('timing') === 'classic' ? 'classic' : game.settings.shotTiming });
      const play = query.get('football');
      // football=cpu|watch|local, or a drill: free, passing, shooting, freeKicks, corners.
      if (play) {
        const drill = ['free', 'passing', 'shooting', 'freeKicks', 'corners'].includes(play) ? (play as Drill) : 'none';
        const o = defaultFootball({ players: play === 'watch' ? [null, null] : play === 'local' ? [0, 1] : [0, null], drill, seed: Number(query.get('seed') ?? 1), intro: !query.has('nointro'), replays: !query.has('noreplay'), level: (query.get('level') as Level | null) ?? 'professional' });
        return game.startFootball(o).then(() => void (document.title = 'ready'));
      }
      document.title = query.has('debug') ? 'ready' : 'ELEVEN';
    })
    .catch((e: Error) => {
      console.error(e);
      fail(e.message);
    });
}
