# Planetwood

A 3D multiplayer "messenger planet" game built on Three.js — a social world where
players meet, chat, run quests and collect daily rewards on a small planet.

## What's in it

The game is organised as discrete systems rather than one monolithic loop, so each
mechanic can be reasoned about on its own:

**World & rendering** — `PlanetSystem`, `SceneSystem`, `MaterialSystem`, `MeshLoader`,
`StreetSystem`, `AnimationSystem`

**Player & avatar** — `PlayerAvatar`, `PlayerInput`, `AvatarCustomizationSystem`

**Social & multiplayer** — `ChatSystem`, `MultiplayerSystem` (Playroom Kit + PeerJS),
`DialogueSystem`, `NPCSystem`, `NPC`

**Progression** — `QuestSystem`, `ProgressionSystem`, `DailyRewardSystem`,
`DeliveryItemSystem`, `QuestUI`, `UISystem`

## Tech stack

| Layer | Technology |
|---|---|
| Client rendering | Three.js (with `three-mesh-bvh` for accelerated raycasting) |
| Client framework | React 19 + Vite |
| Multiplayer | Playroom Kit, PeerJS |
| Protocol | Protocol Buffers (`protobufjs`) |
| Server | Node.js + Express (`jsonwebtoken` auth) |
| Tests | Playwright |

## Running it

```bash
npm install
npm run dev     # client (Vite) and server run together via `concurrently`
```

## Status

An active prototype: substantial systems work is in place, with multiplayer,
quests and progression wired together, but it is not a shipped product.
