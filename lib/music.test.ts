import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search, current, fmtTime, fmtTotal, folderOf, shuffled, artistsOf, encodePlaylist, decodePlaylist, encodeBackup, decodeBackup, mostPlayed, topArtists, type Plays, type Track, keepRecent, nearest } from './music.ts';

test('fmtTime formats and survives junk', () => {
  assert.equal(fmtTime(0), '0:00');
  assert.equal(fmtTime(65), '1:05');
  assert.equal(fmtTime(605), '10:05');
  assert.equal(fmtTime(undefined), '--:--');
  assert.equal(fmtTime(Infinity), '--:--');
});

test('artistsOf splits collaborations but not hyphenated or plus-joined acts', () => {
  assert.deepEqual(artistsOf('Pritam, Arijit Singh & Amitabh Bhattacharya'), [
    'Pritam',
    'Arijit Singh',
    'Amitabh Bhattacharya',
  ]);
  assert.deepEqual(artistsOf('Abdul Hannan & Kaavish'), ['Abdul Hannan', 'Kaavish']);
  assert.deepEqual(artistsOf('Arijit Singh'), ['Arijit Singh']);
  // Single acts whose names contain a separator-looking character.
  assert.deepEqual(artistsOf('Sachin-Jigar'), ['Sachin-Jigar']);
  assert.deepEqual(artistsOf('Dan + Shay & Justin Bieber'), ['Dan + Shay', 'Justin Bieber']);
  assert.deepEqual(artistsOf(''), []);
});

test('artistsOf drops a joined act already credited member by member', () => {
  assert.deepEqual(artistsOf('Garvit - Priyansh, Garvit Soni & Priyansh Srivastava'), [
    'Garvit Soni',
    'Priyansh Srivastava',
  ]);
  assert.deepEqual(artistsOf('Sachin-Jigar, Sachin Sanghvi & Jigar Saraiya'), [
    'Sachin Sanghvi',
    'Jigar Saraiya',
  ]);
  // Only one member credited alone: the act stays.
  assert.deepEqual(artistsOf('Sachin-Jigar & Arijit Singh'), ['Sachin-Jigar', 'Arijit Singh']);
  assert.deepEqual(artistsOf('Arijit Singh, arijit singh'), ['Arijit Singh']);
});

test('shuffled is a permutation, never a resample', () => {
  const src = Array.from({ length: 200 }, (_, i) => i);
  for (let run = 0; run < 20; run++) {
    const out = shuffled(src);
    assert.equal(out.length, src.length);
    // Every element exactly once — the property naive random picking violates.
    assert.deepEqual([...out].sort((a, b) => a - b), src);
  }
  assert.deepEqual(shuffled([]), []);
  assert.deepEqual(shuffled([7]), [7]);
  // The input is left alone.
  const orig = [1, 2, 3];
  shuffled(orig);
  assert.deepEqual(orig, [1, 2, 3]);
});

test('folderOf picks the immediate parent of a folder-picked file', () => {
  assert.equal(folderOf('songs highquality/new/Baaton.m4a'), 'new');
  assert.equal(folderOf('songs highquality/OG/Darkhaast.m4a'), 'OG');
  assert.equal(folderOf('flat/a.m4a'), 'flat');
  // A plain (non-folder) file pick leaves webkitRelativePath empty.
  assert.equal(folderOf(''), undefined);
  assert.equal(folderOf('a.m4a'), undefined);
});

test('fmtTotal reads a playlist as minutes and hours', () => {
  const of = (...secs: number[]) => secs.map((duration) => ({ duration }) as Track);
  assert.equal(fmtTotal(of(200, 220)), '7 min');
  assert.equal(fmtTotal(of(...Array(20).fill(200))), '1 hr 7 min');
  assert.equal(fmtTotal([]), '');
  assert.equal(fmtTotal(of(0)), '');
});

const bundled: Track = {
  id: 'file:new/O Yaara-Abdul Hannan Kaavish.m4a',
  title: 'O Yaara',
  artist: 'Abdul Hannan & Kaavish',
  album: 'O Yaara - Single',
  artwork: '/songs-art/4a3e160aa94fa1bb.jpg',
  preview: '/songs/new/O%20Yaara.m4a?v=9508757',
  duration: 276,
};

test('a playlist survives the round trip through a link', async () => {
  const streamed: Track = {
    id: 'deezer:123',
    title: 'Robbers',
    artist: 'The 1975',
    album: 'The 1975',
    artwork: 'https://cdn.deezer.com/cover.jpg',
    appleUrl: 'https://music.apple.com/search?term=x',
    // Deezer signs previews with an expiry, so they are deliberately not carried.
    preview: 'https://cdn-preview.deezer.com/x.mp3?exp=1',
    duration: 250,
  };
  const code = await encodePlaylist('Late night', [bundled, streamed]);
  assert.ok(!/[+/=]/.test(code), 'must be URL-safe');

  const back = await decodePlaylist(code, [bundled]);
  assert.equal(back?.name, 'Late night');
  // The bundled track comes back whole from the local manifest, previewattached.
  assert.deepEqual(back?.tracks[0], bundled);
  assert.equal(back?.tracks[1].id, 'deezer:123');
  assert.equal(back?.tracks[1].title, 'Robbers');
  assert.equal(back?.tracks[1].preview, undefined);
});

test('local imports cannot travel, and unknown bundled ids are dropped', async () => {
  const local: Track = { id: 'local:1', title: 'Demo', artist: 'Me', album: '', local: true };
  const code = await encodePlaylist('Mine', [local, bundled]);
  // Nothing of the local file is in the payload, and the recipient without that
  // bundled track simply gets an empty list rather than a dead row.
  assert.deepEqual((await decodePlaylist(code, []))?.tracks, []);
  assert.equal((await decodePlaylist(code, [bundled]))?.tracks.length, 1);
});

test('a backup carries every playlist and comes back whole', async () => {
  const file = await encodeBackup({ Drives: [bundled], Empty: [] });
  const back = await decodeBackup(file, [bundled]);
  assert.deepEqual(back, { Drives: [bundled], Empty: [] });
  // Anything that is not one of ours is refused rather than half-applied.
  assert.equal(await decodeBackup('nonsense', []), null);
  assert.equal(await decodeBackup('{"playlists":"nope"}', []), null);
});

test('a hostile link cannot smuggle in a javascript: href', async () => {
  const code = await encodePlaylist('Bad', [
    {
      id: 'deezer:1',
      title: 'x',
      artist: 'y',
      album: '',
      appleUrl: 'javascript:alert(1)',
      artwork: 'javascript:alert(2)',
    },
  ]);
  const t = (await decodePlaylist(code, []))!.tracks[0];
  assert.equal(t.appleUrl, undefined);
  assert.equal(t.artwork, undefined);
});

test('decodePlaylist refuses junk instead of throwing', async () => {
  assert.equal(await decodePlaylist('', []), null);
  assert.equal(await decodePlaylist('not-a-playlist', []), null);
  assert.equal(await decodePlaylist('x'.repeat(200_001), []), null);
});

test('search maps Deezer results into playable tracks', async () => {
  const tracks = await search('daft punk');
  assert.ok(tracks.length > 0, 'expected results');
  for (const t of tracks) {
    assert.ok(t.preview?.startsWith('https://'), `missing preview for ${t.title}`);
    assert.ok(t.id.startsWith('deezer:'));
    assert.ok(t.title && t.artist);
    assert.match(t.appleUrl ?? '', /^https:\/\/music\.apple\.com\/search/);
  }
});

// The whole reason for leaving iTunes: it has no record of this track.
test('search finds streaming-only releases iTunes is missing', async () => {
  const tracks = await search("The 1975 - I'm In Love With You");
  const hit = tracks.find((t) => t.artist === 'The 1975' && /I.m In Love With You/i.test(t.title));
  assert.ok(hit, 'expected The 1975 - I\'m In Love With You');
  assert.ok(hit.artwork?.startsWith('https://'), 'expected cover art');
});

test('search returns nothing for a blank term without calling the API', async () => {
  assert.deepEqual(await search('   '), []);
});

test('current swaps stored copies for the library\'s, keeping unknown tracks', () => {
  const stale = { id: 'file:a.m4a', title: 'A', artist: 'X', preview: '/a' };
  const fresh = { ...stale, words: '/songs-words/a.json?v=1' };
  const gone = { id: 'file:gone.m4a', title: 'G', artist: 'X', preview: '/g' };
  assert.deepEqual(current([stale, gone], [fresh]), [fresh, gone]);
});

test('mostPlayed and topArtists rank by plays in range, splitting collaborations', () => {
  const t = (id: string, artist: string): Track => ({ id, title: id, artist, album: '', artwork: `/${id}.jpg` });
  const plays: Plays = {
    a: { t: t('a', 'Swar'), at: [100, 200, 300] },
    b: { t: t('b', 'Swar & John Rai'), at: [150, 250] },
    c: { t: t('c', 'john rai'), at: [50] },
    d: { t: t('d', 'The 1975'), at: [10, 20, 30, 40] },
  };
  assert.deepEqual(
    mostPlayed(plays).map((x) => [x.track.id, x.n]),
    [['d', 4], ['a', 3], ['b', 2], ['c', 1]],
  );
  // Only plays from 100 on: The 1975's four are all older.
  assert.deepEqual(
    mostPlayed(plays, 100).map((x) => x.track.id),
    ['a', 'b'],
  );
  assert.deepEqual(topArtists(plays, 100), [
    { name: 'Swar', n: 5, art: '/a.jpg', sources: ['library'] },
    { name: 'John Rai', n: 2, art: '/b.jpg', sources: ['library'] },
  ]);
  // Case-only spellings merge, and the more-played spelling wins.
  assert.deepEqual(
    topArtists(plays).find((a) => a.name.toLowerCase() === 'john rai'),
    { name: 'John Rai', n: 3, art: '/b.jpg', sources: ['library'] },
  );
  // An artist heard on YouTube and from the library carries both.
  plays['yt:x'] = { t: t('yt:x', 'Swar'), at: [400] };
  assert.deepEqual(topArtists(plays, 100)[0].sources, ['library', 'youtube']);
});

test('keepRecent keeps the newest 20 of each source, so YouTube cannot crowd out the library', () => {
  const t = (id: string): Track => ({ id, title: id, artist: '', album: '' });
  const list = [
    ...Array.from({ length: 25 }, (_, i) => t(`yt:${i}`)),
    t('file:a'),
    t('file:b'),
  ];
  const kept = keepRecent(list);
  assert.equal(kept.filter((x) => x.id.startsWith('yt:')).length, 20);
  assert.deepEqual(kept.slice(-2).map((x) => x.id), ['file:a', 'file:b']);
  assert.equal(kept[0].id, 'yt:0');
});

test('topArtists shows artists heard only together as one entry, and splits them once they are not', () => {
  const t = (id: string, artist: string): Track => ({ id, title: id, artist, album: '' });
  const plays: Plays = {
    a: { t: t('a', 'Aashir Wajahat & gini'), at: [100, 200, 300, 400] },
    b: { t: t('b', 'Sushant KC'), at: [100] },
  };
  assert.deepEqual(
    topArtists(plays).map((x) => [x.name, x.n]),
    [['Aashir Wajahat & gini', 4], ['Sushant KC', 1]],
  );
  plays.c = { t: t('c', 'gini'), at: [500] };
  assert.deepEqual(
    topArtists(plays).map((x) => [x.name, x.n]),
    [['gini', 5], ['Aashir Wajahat', 4], ['Sushant KC', 1]],
  );
});

const cover = (title: string, artist: string, artwork = '/a.jpg') =>
  ({ id: title, title, artist, artwork }) as Track;
const shelf = [
  cover('Where Do I Go?', 'Tom Frane'),
  cover('Behos', 'Sushant Kc'),
  cover('Muskurayera', 'Sushant Kc'),
  cover('Dhanyabad', 'Sushant Kc & Foeseal'),
  cover('Robbers', 'The 1975'),
];
const heard = (path: string) => nearest(path, shelf).map((h) => h.track.title);

test('a near miss on a title finds the song', () => {
  assert.equal(heard('/where-do-you-go')[0], 'Where Do I Go?');
  assert.match(nearest('/where-do-you-go', shelf)[0].note, /^\d+% match$/);
});

test('the name of an artist offers two of their songs, and no more', () => {
  const hits = nearest('/sushant-kc', shelf);
  assert.equal(hits.length, 2);
  assert.ok(hits.every((h) => h.track.artist.includes('Sushant Kc') && h.note === '100% match'));
});

test('nothing close is one wild guess, the same every time', () => {
  const [hit, ...rest] = nearest('/xyz123', shelf);
  assert.equal(hit.note, 'Wild guess');
  assert.equal(rest.length, 0);
  assert.deepEqual(nearest('/xyz123', shelf), [hit]);
});

test('an empty path or library does not throw', () => {
  assert.equal(nearest('', shelf)[0].note, 'Wild guess');
  assert.deepEqual(nearest('/robbers', []), []);
});
