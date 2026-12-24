# Mixer

Channels with their own volume and EQ, and apps sorted onto them.

## Sub-features

- `mixer-add` adds the Media or the Chat channel, in either order.
- `mixer-balance` moves the balance (Game and Media against Chat), shows what it turned down on each channel, and Reset brings it back.
- `advanced-channel` (on a channel's page): the same for the strip.
- `reset-channel` (on a channel's page): the compressor's Reset puts its numbers back, leaves it on, and leaves Chat's alone.
- `loudness-channel` (on a channel's page): "Loudness equalization (compressor)". Soften loud sounds moves Sensitivity and Ratio together, a hand-set Ratio reads "Custom" with "Advanced (changed)", Reset puts it back; the "i" opens on hover, on a click (the switch stays) and from the keyboard, and its numbers follow Boost.
- `mixer-move` moves an app to another channel.
- `mixer-keep` remembers where the app was.

## How to get to it (user POV)

- Mixer in the sidebar. Move an app by dragging it, or focus it and press left or right.

## Driving it with drive.mjs

Preconditions: audio started.

- `journeys mixer`: `Add Media channel`, clicks Spotify, `key ArrowRight`, reloads with `?media`.
- `journeys chat-first balance-with balance-nochat`: Chat without Media ("Game against Chat"), the balance towards each side, Reset, and Media without Chat, where there is no balance.

## Gotchas

- The mock forgets an added device on reload, so reload with `?media`, `?chat` or `?media&chat`.
