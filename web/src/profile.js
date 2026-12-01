// Builds a Jellyfin DeviceProfile from what this browser / TV can actually decode.
// Goal on a weak server: direct play or remux (copy) whenever possible, transcode only when needed.

import { platform } from './api.js';

const v = document.createElement('video');
function can(type) {
  try {
    if (v.canPlayType && v.canPlayType(type).replace(/no/, '')) return true;
  } catch (e) {}
  try {
    return !!(window.MediaSource && MediaSource.isTypeSupported(type));
  } catch (e) {
    return false;
  }
}

// The Android/Fire TV shell reports whether the TV panel does HDR (the WebView itself doesn't say).
function nativeHdr() {
  try {
    if (window.BassFinNative && BassFinNative.hdr) return !!BassFinNative.hdr();
  } catch (e) {}
  return false;
}

export function caps() {
  const p = platform();
  const tvNative = p === 'LG webOS' || p === 'Samsung Tizen';
  return {
    hevc: can('video/mp4; codecs="hvc1.1.6.L150.B0"') || can('video/mp4; codecs="hev1.1.6.L150.B0"') || tvNative,
    hevc10: can('video/mp4; codecs="hvc1.2.4.L153.B0"') || can('video/mp4; codecs="hev1.2.4.L153.B0"') || tvNative,
    hdr: tvNative || nativeHdr() || !!(window.matchMedia && matchMedia('(dynamic-range: high)').matches),
    av1: can('video/mp4; codecs="av01.0.08M.08"'),
    av1hdr: can('video/mp4; codecs="av01.0.08M.10"'),
    vp9: can('video/webm; codecs="vp9"'),
    ac3: can('audio/mp4; codecs="ac-3"') || tvNative,
    dts: can('audio/mp4; codecs="dtsc"') || can('audio/vnd.dts') || tvNative,
    eac3: can('audio/mp4; codecs="ec-3"') || tvNative,
    mkv: tvNative || can('video/x-matroska'),
    nativeHls: !!v.canPlayType('application/vnd.apple.mpegurl').replace(/no/, ''),
    mse: !!window.MediaSource,
  };
}

// opts.safe: the "always works" fallback — H.264 + stereo AAC in MPEG-TS, no direct play.
// HDR kinds the TV decodes itself, HDR panel or not. On an SDR panel Android/browsers map HDR down themselves;
// the alternative is a server transcode, which on this server is software 10-bit decoding with tone mapping off:
// it stutters (0.3–0.9x on 4K) and looks just as washed out.
const HDR_OK = 'SDR|HDR10|HDR10Plus|HLG';

// TV WebViews play only the file's default audio track; a different language needs a server remux.
function canSwitchAudio() {
  return !!(v.audioTracks && typeof v.audioTracks.length === 'number');
}

export function deviceProfile(maxBitrate, opts) {
  opts = opts || {};
  if (opts.safe) return safeProfile(maxBitrate);
  const c = caps();
  const vcodecs = ['h264'].concat(c.hevc ? ['hevc'] : [], c.av1 ? ['av1'] : [], c.vp9 ? ['vp9'] : []);
  const acodecs = ['aac', 'mp3', 'opus', 'flac', 'alac'].concat(c.ac3 ? ['ac3'] : [], c.eac3 ? ['eac3'] : []);
  const hlsAudio = ['aac'].concat(c.ac3 ? ['ac3'] : [], c.eac3 ? ['eac3'] : []);
  const direct = [
    { Container: 'mp4,m4v,mov', Type: 'Video', VideoCodec: vcodecs.join(','), AudioCodec: acodecs.join(',') },
    { Container: 'mp3,aac,m4a,flac,opus,ogg,wav', Type: 'Audio' },
  ];
  if (c.vp9 || c.av1) direct.push({ Container: 'webm', Type: 'Video', VideoCodec: 'vp8,vp9,av1', AudioCodec: 'vorbis,opus' });
  if (c.mkv) direct.push({ Container: 'mkv', Type: 'Video', VideoCodec: vcodecs.join(','), AudioCodec: acodecs.concat(c.dts ? ['dts'] : []).join(',') });

  return {
    Name: 'CarpFin ' + platform(),
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: 400000000,
    MusicStreamingTranscodingBitrate: 384000,
    DirectPlayProfiles: direct,
    TranscodingProfiles: [
      {
        Container: 'mp4',
        Type: 'Video',
        Protocol: 'hls',
        Context: 'Streaming',
        VideoCodec: (c.hevc ? 'hevc,' : '') + (c.av1 ? 'av1,' : '') + 'h264',
        AudioCodec: hlsAudio.join(','),
        MaxAudioChannels: '6',
        MinSegments: '1',
        BreakOnNonKeyFrames: true,
      },
      { Container: 'ts', Type: 'Video', Protocol: 'hls', Context: 'Streaming', VideoCodec: 'h264', AudioCodec: 'aac', MaxAudioChannels: '6', BreakOnNonKeyFrames: true },
      { Container: 'mp4', Type: 'Audio', Protocol: 'hls', Context: 'Streaming', AudioCodec: 'aac', MaxAudioChannels: '6' },
    ],
    ContainerProfiles: [],
    CodecProfiles: [
      {
        Type: 'Video',
        Codec: 'h264',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'VideoLevel', Value: '52', IsRequired: false },
        ],
      },
    ].concat(canSwitchAudio() ? [] : [{ Type: 'VideoAudio', Conditions: [{ Condition: 'Equals', Property: 'IsSecondaryAudio', Value: 'false', IsRequired: false }] }], [
      {
        Type: 'Video',
        Codec: 'av1',
        Conditions: [{ Condition: 'EqualsAny', Property: 'VideoRangeType', Value: HDR_OK, IsRequired: false }].concat(c.av1hdr ? [] : [{ Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false }]),
      },
      {
        Type: 'Video',
        Codec: 'hevc',
        Conditions: [
          // Dolby Vision profile 5 (plain "DOVI") has no HDR10 base layer: browsers show it purple/green, so the
          // server converts it. Every other HDR kind plays on the TV, even on an SDR panel (see HDR_OK).
          { Condition: 'EqualsAny', Property: 'VideoRangeType', Value: HDR_OK + '|DOVIWithHDR10|DOVIWithHDR10Plus|DOVIWithHLG|DOVIWithSDR', IsRequired: false },
        ].concat(c.hevc10 ? [] : [{ Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false }]),
      },
    ]),
    SubtitleProfiles: [
      { Format: 'vtt', Method: 'External' },
      { Format: 'webvtt', Method: 'External' },
      { Format: 'srt', Method: 'External' },
      { Format: 'subrip', Method: 'External' },
      { Format: 'ass', Method: 'External' },
      { Format: 'ssa', Method: 'External' },
      // PGS (Blu-ray) subtitles are drawn on the TV (libpgs): burning them in would force a full video transcode
      { Format: 'pgssub', Method: 'External' },
      { Format: 'pgs', Method: 'External' },
      { Format: 'dvdsub', Method: 'Encode' },
      { Format: 'dvbsub', Method: 'Encode' },
    ],
    ResponseProfiles: [{ Type: 'Video', Container: 'm4v', MimeType: 'video/mp4' }],
  };
}

function safeProfile(maxBitrate) {
  return {
    Name: 'CarpFin safe ' + platform(),
    MaxStreamingBitrate: Math.min(maxBitrate, 20000000),
    MaxStaticBitrate: 20000000,
    DirectPlayProfiles: [],
    TranscodingProfiles: [
      { Container: 'ts', Type: 'Video', Protocol: 'hls', Context: 'Streaming', VideoCodec: 'h264', AudioCodec: 'aac', MaxAudioChannels: '2', BreakOnNonKeyFrames: true },
    ],
    ContainerProfiles: [],
    CodecProfiles: [
      {
        Type: 'Video',
        Codec: 'h264',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'VideoLevel', Value: '51', IsRequired: false },
          { Condition: 'EqualsAny', Property: 'VideoRangeType', Value: 'SDR', IsRequired: false },
        ],
      },
    ],
    SubtitleProfiles: [
      { Format: 'vtt', Method: 'External' },
      { Format: 'srt', Method: 'External' },
      { Format: 'subrip', Method: 'External' },
      { Format: 'ass', Method: 'Encode' },
      { Format: 'ssa', Method: 'Encode' },
      { Format: 'pgssub', Method: 'Encode' },
      { Format: 'dvdsub', Method: 'Encode' },
    ],
  };
}
