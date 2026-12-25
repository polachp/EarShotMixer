# Mixer

Channels with their own volume and EQ, and apps sorted onto them.

## Sub-features

- `mixer-add` adds the Media or the Chat channel, in either order.
- `mixer-balance` moves the balance (Game and Media against Chat), shows how much quieter each side and each channel is, and a double-click brings it back.
- `output-volume` turns the Output card's fader down (the channels stay), reloads, mutes it, sees that said on the ear test and the channel's page, unmutes it there, and a double-click puts it back. The gain the engine would get is in `window.outputVolume`.
- `output-master` (issue #78): the Output beside the channels lists each with the level it arrives at, follows the balance and Mute, and leaves out a channel that isn't set up; the Balance's names have their channels' colours.
- `advanced-channel` (on a channel's page): the same for the strip.
- `reset-channel` (on a channel's page): the compressor's Reset is there only while a number is changed, and nothing moves when it appears; from the keyboard it puts the numbers back, leaves the compressor on and Chat's alone, and hands the focus to the switch.
- `loudness-channel` (on a channel's page): "Loudness equalization (compressor)". Soften loud sounds moves Sensitivity and Ratio together, a hand-set Ratio reads "Custom" with "Advanced (changed)", Reset puts it back; the "i" opens on hover, on a click (the switch stays) and from the keyboard, and its numbers follow Boost.
- `chat-noise` (on Chat's page): "Remove background noise" sits between the EQ and the compressor, Off by default, survives a reload, a preset, Flat and EQ off, reaches the plan as `noiseRemoval` on Chat only, is not on Game or Media, reads Off and is disabled at `?chat44` (the Chat device at 44.1 kHz), and a double-click puts it back to Off.
- `mixer-move` moves an app to another channel.
- `mixer-keep` remembers where the app was.

## How to get to it (user POV)

- Mixer in the sidebar. Move an app by dragging it, or focus it and press left or right.

## Driving it with drive.mjs

Preconditions: audio started.

- `journeys mixer`: `Add Media channel`, clicks Spotify, `key ArrowRight`, reloads with `?media`.
- `journeys chat-first balance-with balance-nochat`: Chat without Media ("Game against Chat"), the balance towards each side, the double-click, and Media without Chat, where there is no balance.

## Gotchas

- The mock forgets an added device on reload, so reload with `?media`, `?chat` or `?media&chat`. `?chat44` is Chat at 44.1 kHz.
- The mock keeps the last plan in `window.plan`; read it with `call` into a `data-` attribute and `see` that.
