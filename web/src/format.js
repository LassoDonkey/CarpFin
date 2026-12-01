// Display helpers: runtime, facts line, quality chips.

const TICKS = 10000000;

export function runtime(ticks) {
  if (!ticks) return '';
  const m = Math.round(ticks / TICKS / 60);
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}

export function clock(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

export function timeLeft(item) {
  const ud = item.UserData || {};
  if (!ud.PlaybackPositionTicks || !item.RunTimeTicks) return '';
  const left = item.RunTimeTicks - ud.PlaybackPositionTicks;
  if (left <= 0) return '';
  return runtime(left) + ' left';
}

export function progress(item) {
  const ud = item.UserData || {};
  if (ud.PlayedPercentage) return Math.min(100, ud.PlayedPercentage);
  if (ud.PlaybackPositionTicks && item.RunTimeTicks) return Math.min(100, (100 * ud.PlaybackPositionTicks) / item.RunTimeTicks);
  return 0;
}

export function epLabel(item) {
  if (item.Type !== 'Episode') return '';
  const s = item.ParentIndexNumber;
  const e = item.IndexNumber;
  if (s == null && e == null) return '';
  return (s != null ? 'S' + s : '') + (s != null && e != null ? ' · ' : '') + (e != null ? 'E' + e : '');
}

export function title(item) {
  return item.Type === 'Episode' ? item.SeriesName || item.Name : item.Name;
}

export function facts(item) {
  const out = [];
  if (item.Type === 'Series') {
    if (item.ProductionYear) {
      const end = item.EndDate ? new Date(item.EndDate).getFullYear() : null;
      out.push(item.Status === 'Continuing' ? item.ProductionYear + ' –' : end && end !== item.ProductionYear ? item.ProductionYear + ' – ' + end : String(item.ProductionYear));
    }
    if (item.ChildCount) out.push(item.ChildCount + (item.ChildCount === 1 ? ' Season' : ' Seasons'));
  } else {
    if (item.ProductionYear) out.push(String(item.ProductionYear));
    if (item.RunTimeTicks) out.push(runtime(item.RunTimeTicks));
  }
  if (item.CommunityRating) out.push('★ ' + item.CommunityRating.toFixed(1));
  return out;
}

export function genres(item, n) {
  return (item.Genres || []).slice(0, n || 2).join(' · ');
}

export function chips(item) {
  const out = [];
  if (item.OfficialRating) out.push(item.OfficialRating);
  const streams = item.MediaStreams || (item.MediaSources && item.MediaSources[0] && item.MediaSources[0].MediaStreams) || [];
  const v = streams.find((s) => s.Type === 'Video');
  const a = streams.filter((s) => s.Type === 'Audio');
  if (v) {
    if ((v.Width || 0) >= 3800 || (v.Height || 0) >= 2000) out.push('4K');
    else if ((v.Width || 0) >= 1200 || (v.Height || 0) >= 700) out.push('HD');
    const r = v.VideoRangeType || v.VideoRange || '';
    if (/^DOVI/i.test(r)) out.push('Dolby Vision');
    else if (/HDR10Plus/i.test(r)) out.push('HDR10+');
    else if (/HDR|HLG/i.test(r)) out.push('HDR');
  }
  const best = a.reduce((m, s) => Math.max(m, s.Channels || 0), 0);
  if (best >= 8) out.push('7.1');
  else if (best >= 6) out.push('5.1');
  if (a.some((s) => /atmos/i.test((s.DisplayTitle || '') + ' ' + (s.Profile || '')))) out.push('Atmos');
  if (streams.some((s) => s.Type === 'Subtitle')) out.push('CC');
  return out;
}

export function tagline(item) {
  return (item.Taglines && item.Taglines[0]) || '';
}
