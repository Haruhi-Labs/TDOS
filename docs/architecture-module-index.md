# 架构模块索引

源码基线 `17d81dc`（生成时工作树）。共 283 个 JS/TS 模块，范围为 `shared`、`server`、`src`。样式、素材、测试、发布脚本不在此索引中。

运行 `node scripts/generate-architecture-index.mjs` 更新。出入边只统计本表范围内不同模块间的静态运行时引用，不计纯类型和动态导入。行数与引用数量不衡量架构质量，状态持有和实际消费见 [架构地图](architecture-map.md)。

## `server`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [config.ts](../server/config.ts) | 49 | 1 | 7 |
| [game-identity.ts](../server/game-identity.ts) | 123 | 0 | 1 |
| [input-queue.ts](../server/input-queue.ts) | 130 | 1 | 1 |
| [match-runtime.ts](../server/match-runtime.ts) | 126 | 4 | 1 |
| [protocol.ts](../server/protocol.ts) | 103 | 0 | 2 |
| [room-lifecycle.ts](../server/room-lifecycle.ts) | 718 | 6 | 1 |
| [room-registry.ts](../server/room-registry.ts) | 587 | 5 | 1 |
| [room-state.ts](../server/room-state.ts) | 6 | 0 | 2 |
| [room.ts](../server/room.ts) | 430 | 5 | 1 |
| [server-main.ts](../server/server-main.ts) | 1073 | 19 | 0 |
| [server.js](../server/server.js) | 7 | 0 | 0 |
| [snapshot-stream.ts](../server/snapshot-stream.ts) | 313 | 4 | 1 |
| [statistics-records.ts](../server/statistics-records.ts) | 286 | 5 | 1 |
| [statistics-store.ts](../server/statistics-store.ts) | 730 | 5 | 2 |

## `shared`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [game-core.ts](../shared/game-core.ts) | 48 | 8 | 3 |
| [game-version.ts](../shared/game-version.ts) | 15 | 0 | 7 |
| [network-patch.ts](../shared/network-patch.ts) | 266 | 0 | 3 |
| [statistics-version.ts](../shared/statistics-version.ts) | 19 | 1 | 2 |

## `shared/data`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [plain-data.ts](../shared/data/plain-data.ts) | 34 | 0 | 28 |
| [readonly-id-set.ts](../shared/data/readonly-id-set.ts) | 14 | 0 | 4 |

## `shared/game/adapters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [aircraft-port.ts](../shared/game/adapters/aircraft-port.ts) | 32 | 2 | 1 |
| [beam-port.ts](../shared/game/adapters/beam-port.ts) | 80 | 4 | 1 |
| [collision-port.ts](../shared/game/adapters/collision-port.ts) | 29 | 0 | 1 |
| [combat-targets.ts](../shared/game/adapters/combat-targets.ts) | 108 | 0 | 1 |
| [fire-control.ts](../shared/game/adapters/fire-control.ts) | 68 | 1 | 1 |
| [formation-port.ts](../shared/game/adapters/formation-port.ts) | 40 | 0 | 1 |
| [navigation-port.ts](../shared/game/adapters/navigation-port.ts) | 45 | 0 | 1 |
| [ship-combat-port.ts](../shared/game/adapters/ship-combat-port.ts) | 56 | 4 | 1 |
| [team-skill-port.ts](../shared/game/adapters/team-skill-port.ts) | 71 | 6 | 1 |
| [visibility-port.ts](../shared/game/adapters/visibility-port.ts) | 21 | 1 | 1 |

## `shared/game/ai`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [actions.ts](../shared/game/ai/actions.ts) | 70 | 1 | 3 |
| [bot-controller.ts](../shared/game/ai/bot-controller.ts) | 60 | 1 | 2 |

## `shared/game/ai/bridge`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [action-port.ts](../shared/game/ai/bridge/action-port.ts) | 156 | 4 | 2 |
| [fleet-port.ts](../shared/game/ai/bridge/fleet-port.ts) | 26 | 2 | 1 |
| [fleet-runner.ts](../shared/game/ai/bridge/fleet-runner.ts) | 25 | 3 | 1 |
| [match.types.ts](../shared/game/ai/bridge/match.types.ts) | 13 | 0 | 0 |
| [observation.ts](../shared/game/ai/bridge/observation.ts) | 676 | 7 | 3 |
| [runner.ts](../shared/game/ai/bridge/runner.ts) | 53 | 4 | 1 |

## `shared/game/ai/params`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [default.ts](../shared/game/ai/params/default.ts) | 719 | 0 | 1 |
| [difficulty.ts](../shared/game/ai/params/difficulty.ts) | 59 | 0 | 6 |
| [index.ts](../shared/game/ai/params/index.ts) | 180 | 3 | 2 |
| [presets.ts](../shared/game/ai/params/presets.ts) | 16 | 0 | 1 |

## `shared/game/ai/policy`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [commands.ts](../shared/game/ai/policy/commands.ts) | 40 | 1 | 1 |
| [debug-state.ts](../shared/game/ai/policy/debug-state.ts) | 289 | 1 | 1 |
| [fact-calculations.ts](../shared/game/ai/policy/fact-calculations.ts) | 47 | 3 | 1 |
| [observation-view.ts](../shared/game/ai/policy/observation-view.ts) | 160 | 1 | 8 |
| [observation.types.ts](../shared/game/ai/policy/observation.types.ts) | 83 | 0 | 0 |
| [policy-inputs.ts](../shared/game/ai/policy/policy-inputs.ts) | 66 | 0 | 1 |
| [policy-program.ts](../shared/game/ai/policy/policy-program.ts) | 231 | 13 | 1 |
| [rule-policy.ts](../shared/game/ai/policy/rule-policy.ts) | 644 | 11 | 1 |
| [view.ts](../shared/game/ai/policy/view.ts) | 59 | 2 | 1 |

## `shared/game/ai/policy/algorithms`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [evaluation.ts](../shared/game/ai/policy/algorithms/evaluation.ts) | 306 | 3 | 12 |
| [facts.types.ts](../shared/game/ai/policy/algorithms/facts.types.ts) | 45 | 0 | 0 |
| [geometry.ts](../shared/game/ai/policy/algorithms/geometry.ts) | 58 | 2 | 3 |
| [mode.ts](../shared/game/ai/policy/algorithms/mode.ts) | 188 | 1 | 1 |

## `shared/game/ai/policy/characters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [asakura.ts](../shared/game/ai/policy/characters/asakura.ts) | 130 | 3 | 1 |
| [bunny-haruhi.ts](../shared/game/ai/policy/characters/bunny-haruhi.ts) | 9 | 1 | 1 |
| [decision-view.ts](../shared/game/ai/policy/characters/decision-view.ts) | 37 | 1 | 2 |
| [future1096.ts](../shared/game/ai/policy/characters/future1096.ts) | 60 | 2 | 1 |
| [haruhi.ts](../shared/game/ai/policy/characters/haruhi.ts) | 47 | 3 | 1 |
| [index.ts](../shared/game/ai/policy/characters/index.ts) | 32 | 10 | 4 |
| [koizumi.ts](../shared/game/ai/policy/characters/koizumi.ts) | 28 | 1 | 1 |
| [kyon.ts](../shared/game/ai/policy/characters/kyon.ts) | 9 | 0 | 1 |
| [shamisen.ts](../shared/game/ai/policy/characters/shamisen.ts) | 19 | 0 | 1 |
| [tsuruya.ts](../shared/game/ai/policy/characters/tsuruya.ts) | 21 | 0 | 1 |
| [yuki.ts](../shared/game/ai/policy/characters/yuki.ts) | 11 | 0 | 1 |

## `shared/game/ai/policy/fleet`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [compatibility.ts](../shared/game/ai/policy/fleet/compatibility.ts) | 7 | 1 | 3 |
| [controller.ts](../shared/game/ai/policy/fleet/controller.ts) | 41 | 4 | 1 |
| [formation.ts](../shared/game/ai/policy/fleet/formation.ts) | 81 | 3 | 2 |
| [model.ts](../shared/game/ai/policy/fleet/model.ts) | 33 | 2 | 1 |
| [network.ts](../shared/game/ai/policy/fleet/network.ts) | 44 | 1 | 1 |
| [orders.ts](../shared/game/ai/policy/fleet/orders.ts) | 239 | 5 | 1 |
| [selected.ts](../shared/game/ai/policy/fleet/selected.ts) | 32 | 2 | 1 |
| [sensing.ts](../shared/game/ai/policy/fleet/sensing.ts) | 127 | 1 | 3 |

## `shared/game/ai/policy/heuristics`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [context.ts](../shared/game/ai/policy/heuristics/context.ts) | 323 | 4 | 1 |
| [detached.ts](../shared/game/ai/policy/heuristics/detached.ts) | 405 | 3 | 1 |
| [energy.ts](../shared/game/ai/policy/heuristics/energy.ts) | 93 | 1 | 1 |
| [movement.ts](../shared/game/ai/policy/heuristics/movement.ts) | 607 | 7 | 1 |
| [scout.ts](../shared/game/ai/policy/heuristics/scout.ts) | 146 | 3 | 1 |
| [skills.ts](../shared/game/ai/policy/heuristics/skills.ts) | 169 | 5 | 1 |
| [split.ts](../shared/game/ai/policy/heuristics/split.ts) | 107 | 3 | 1 |
| [targets.ts](../shared/game/ai/policy/heuristics/targets.ts) | 382 | 2 | 1 |

## `shared/game/ai/policy/state`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [belief.ts](../shared/game/ai/policy/state/belief.ts) | 249 | 2 | 1 |
| [intel-tracker.ts](../shared/game/ai/policy/state/intel-tracker.ts) | 704 | 6 | 1 |
| [search-navigation.ts](../shared/game/ai/policy/state/search-navigation.ts) | 85 | 2 | 1 |
| [skill-decision-cycle.ts](../shared/game/ai/policy/state/skill-decision-cycle.ts) | 133 | 2 | 1 |

## `shared/game/ai/policy/tactics`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [bunny-stage.ts](../shared/game/ai/policy/tactics/bunny-stage.ts) | 58 | 3 | 3 |
| [character-counterplay.ts](../shared/game/ai/policy/tactics/character-counterplay.ts) | 528 | 2 | 5 |
| [shamisen-hunt.ts](../shared/game/ai/policy/tactics/shamisen-hunt.ts) | 371 | 2 | 3 |
| [yuki-scout.ts](../shared/game/ai/policy/tactics/yuki-scout.ts) | 403 | 3 | 1 |

## `shared/game/characters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [catalog.ts](../shared/game/characters/catalog.ts) | 287 | 2 | 40 |

## `shared/game/characters/abilities`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [attribute-evaluation.ts](../shared/game/characters/abilities/attribute-evaluation.ts) | 65 | 6 | 1 |
| [attribute-facts.ts](../shared/game/characters/abilities/attribute-facts.ts) | 60 | 4 | 1 |
| [character-rules.ts](../shared/game/characters/abilities/character-rules.ts) | 49 | 4 | 1 |

## `shared/game/characters/asakura`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/asakura/extension.ts) | 50 | 4 | 1 |
| [vision-wave-port.ts](../shared/game/characters/asakura/vision-wave-port.ts) | 49 | 1 | 1 |
| [vision-wave.ts](../shared/game/characters/asakura/vision-wave.ts) | 126 | 2 | 4 |

## `shared/game/characters/assembly`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [active-skills.ts](../shared/game/characters/assembly/active-skills.ts) | 8 | 2 | 1 |
| [character-assembly.ts](../shared/game/characters/assembly/character-assembly.ts) | 16 | 6 | 2 |
| [character-battle.ts](../shared/game/characters/assembly/character-battle.ts) | 15 | 2 | 1 |
| [character-team.ts](../shared/game/characters/assembly/character-team.ts) | 24 | 2 | 1 |
| [common.ts](../shared/game/characters/assembly/common.ts) | 43 | 4 | 1 |
| [extension-contract.ts](../shared/game/characters/assembly/extension-contract.ts) | 124 | 0 | 8 |
| [registry.ts](../shared/game/characters/assembly/registry.ts) | 18 | 10 | 8 |
| [ship-effects.ts](../shared/game/characters/assembly/ship-effects.ts) | 30 | 2 | 1 |
| [types.ts](../shared/game/characters/assembly/types.ts) | 161 | 0 | 0 |

## `shared/game/characters/bunny-haruhi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [companion-rules.ts](../shared/game/characters/bunny-haruhi/companion-rules.ts) | 172 | 1 | 4 |
| [companion-runtime.ts](../shared/game/characters/bunny-haruhi/companion-runtime.ts) | 223 | 2 | 6 |
| [config.ts](../shared/game/characters/bunny-haruhi/config.ts) | 55 | 0 | 12 |
| [extension.ts](../shared/game/characters/bunny-haruhi/extension.ts) | 76 | 8 | 1 |
| [form-port.ts](../shared/game/characters/bunny-haruhi/form-port.ts) | 110 | 9 | 5 |
| [form-runtime.ts](../shared/game/characters/bunny-haruhi/form-runtime.ts) | 65 | 2 | 1 |
| [projection.ts](../shared/game/characters/bunny-haruhi/projection.ts) | 156 | 9 | 1 |
| [rules.ts](../shared/game/characters/bunny-haruhi/rules.ts) | 334 | 3 | 7 |
| [stage-port.ts](../shared/game/characters/bunny-haruhi/stage-port.ts) | 109 | 2 | 3 |
| [stage-runtime.ts](../shared/game/characters/bunny-haruhi/stage-runtime.ts) | 125 | 1 | 1 |
| [support.ts](../shared/game/characters/bunny-haruhi/support.ts) | 45 | 2 | 5 |
| [view-params.ts](../shared/game/characters/bunny-haruhi/view-params.ts) | 28 | 2 | 4 |

## `shared/game/characters/future1096`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/future1096/extension.ts) | 28 | 2 | 1 |
| [flagship-form.ts](../shared/game/characters/future1096/flagship-form.ts) | 44 | 0 | 3 |
| [form-port.ts](../shared/game/characters/future1096/form-port.ts) | 16 | 1 | 1 |

## `shared/game/characters/haruhi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/haruhi/extension.ts) | 85 | 10 | 1 |
| [flagship-port.ts](../shared/game/characters/haruhi/flagship-port.ts) | 27 | 4 | 1 |
| [flagship-runtime.ts](../shared/game/characters/haruhi/flagship-runtime.ts) | 42 | 1 | 1 |
| [flagship.ts](../shared/game/characters/haruhi/flagship.ts) | 113 | 3 | 8 |
| [hero-power-runtime.ts](../shared/game/characters/haruhi/hero-power-runtime.ts) | 28 | 2 | 1 |
| [hero-power.ts](../shared/game/characters/haruhi/hero-power.ts) | 213 | 1 | 4 |
| [support.ts](../shared/game/characters/haruhi/support.ts) | 167 | 2 | 10 |

## `shared/game/characters/interactions`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [character-contacts.ts](../shared/game/characters/interactions/character-contacts.ts) | 134 | 9 | 3 |
| [character-launch.ts](../shared/game/characters/interactions/character-launch.ts) | 47 | 3 | 3 |
| [projectile-phase.ts](../shared/game/characters/interactions/projectile-phase.ts) | 111 | 6 | 1 |
| [ship-destruction.ts](../shared/game/characters/interactions/ship-destruction.ts) | 24 | 2 | 1 |
| [support-conversion.ts](../shared/game/characters/interactions/support-conversion.ts) | 54 | 3 | 1 |

## `shared/game/characters/koizumi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [barrier.ts](../shared/game/characters/koizumi/barrier.ts) | 373 | 2 | 5 |
| [extension.ts](../shared/game/characters/koizumi/extension.ts) | 54 | 3 | 1 |
| [orb.ts](../shared/game/characters/koizumi/orb.ts) | 404 | 2 | 3 |

## `shared/game/characters/kyon`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/kyon/extension.ts) | 40 | 1 | 1 |

## `shared/game/characters/shamisen`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [claw.ts](../shared/game/characters/shamisen/claw.ts) | 81 | 1 | 1 |
| [extension.ts](../shared/game/characters/shamisen/extension.ts) | 67 | 4 | 1 |
| [hunt.ts](../shared/game/characters/shamisen/hunt.ts) | 92 | 1 | 5 |

## `shared/game/characters/tsuruya`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/tsuruya/extension.ts) | 32 | 2 | 1 |
| [sponsor-effect.ts](../shared/game/characters/tsuruya/sponsor-effect.ts) | 29 | 0 | 1 |
| [sponsor-port.ts](../shared/game/characters/tsuruya/sponsor-port.ts) | 19 | 1 | 1 |

## `shared/game/characters/yuki`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.ts](../shared/game/characters/yuki/extension.ts) | 38 | 2 | 1 |
| [radar-port.ts](../shared/game/characters/yuki/radar-port.ts) | 41 | 1 | 1 |
| [radar-runtime.ts](../shared/game/characters/yuki/radar-runtime.ts) | 117 | 2 | 1 |

## `shared/game/foundation`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [constants.ts](../shared/game/foundation/constants.ts) | 9 | 0 | 25 |
| [math.ts](../shared/game/foundation/math.ts) | 142 | 1 | 61 |
| [rng.ts](../shared/game/foundation/rng.ts) | 62 | 0 | 12 |

## `shared/game/model`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [burst.ts](../shared/game/model/burst.ts) | 39 | 1 | 1 |
| [floating-text.ts](../shared/game/model/floating-text.ts) | 68 | 2 | 1 |
| [model-support.ts](../shared/game/model/model-support.ts) | 317 | 3 | 19 |
| [projectile.ts](../shared/game/model/projectile.ts) | 179 | 4 | 1 |
| [scout.ts](../shared/game/model/scout.ts) | 328 | 3 | 2 |
| [ship.ts](../shared/game/model/ship.ts) | 603 | 14 | 1 |
| [team.ts](../shared/game/model/team.ts) | 539 | 21 | 1 |
| [wingman.ts](../shared/game/model/wingman.ts) | 195 | 2 | 1 |

## `shared/game/projection`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [battle-state.ts](../shared/game/projection/battle-state.ts) | 208 | 4 | 1 |
| [projection-order.ts](../shared/game/projection/projection-order.ts) | 15 | 0 | 3 |
| [ship-projection.ts](../shared/game/projection/ship-projection.ts) | 52 | 4 | 1 |
| [status-effect-definitions.ts](../shared/game/projection/status-effect-definitions.ts) | 50 | 0 | 4 |
| [status-effects.ts](../shared/game/projection/status-effects.ts) | 34 | 3 | 2 |
| [team-projection.ts](../shared/game/projection/team-projection.ts) | 39 | 4 | 1 |

## `shared/game/rules`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [combat-rules.ts](../shared/game/rules/combat-rules.ts) | 33 | 0 | 15 |
| [contact-geometry.ts](../shared/game/rules/contact-geometry.ts) | 94 | 1 | 6 |
| [damage.ts](../shared/game/rules/damage.ts) | 28 | 0 | 7 |
| [side-outcome.ts](../shared/game/rules/side-outcome.ts) | 277 | 1 | 7 |
| [team-relations.ts](../shared/game/rules/team-relations.ts) | 114 | 0 | 6 |
| [throttle.ts](../shared/game/rules/throttle.ts) | 53 | 0 | 12 |

## `shared/game/runtime`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [action-dispatcher.ts](../shared/game/runtime/action-dispatcher.ts) | 95 | 1 | 3 |
| [battle-mode.ts](../shared/game/runtime/battle-mode.ts) | 304 | 6 | 1 |
| [battle-runtime.ts](../shared/game/runtime/battle-runtime.ts) | 568 | 26 | 1 |
| [fixed-step-clock.ts](../shared/game/runtime/fixed-step-clock.ts) | 49 | 1 | 2 |
| [fleet-registry.ts](../shared/game/runtime/fleet-registry.ts) | 295 | 2 | 1 |
| [match-feedback.ts](../shared/game/runtime/match-feedback.ts) | 62 | 2 | 1 |
| [match-simulation.ts](../shared/game/runtime/match-simulation.ts) | 34 | 4 | 2 |
| [match-telemetry.ts](../shared/game/runtime/match-telemetry.ts) | 122 | 1 | 1 |
| [match-topology.ts](../shared/game/runtime/match-topology.ts) | 309 | 5 | 2 |
| [simulation-time.ts](../shared/game/runtime/simulation-time.ts) | 15 | 2 | 1 |

## `shared/game/systems`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [aircraft-operations.ts](../shared/game/systems/aircraft-operations.ts) | 184 | 1 | 1 |
| [beam-system.ts](../shared/game/systems/beam-system.ts) | 147 | 1 | 1 |
| [collision-system.ts](../shared/game/systems/collision-system.ts) | 74 | 1 | 3 |
| [expanding-wave.ts](../shared/game/systems/expanding-wave.ts) | 59 | 1 | 2 |
| [fleet-formation.ts](../shared/game/systems/fleet-formation.ts) | 209 | 0 | 1 |
| [fleet-roster.ts](../shared/game/systems/fleet-roster.ts) | 42 | 0 | 1 |
| [hull-damage.ts](../shared/game/systems/hull-damage.ts) | 43 | 1 | 1 |
| [projectile-system.ts](../shared/game/systems/projectile-system.ts) | 50 | 0 | 1 |
| [ship-navigation.ts](../shared/game/systems/ship-navigation.ts) | 406 | 3 | 1 |
| [ship-status.ts](../shared/game/systems/ship-status.ts) | 34 | 0 | 1 |
| [skill-cycle.ts](../shared/game/systems/skill-cycle.ts) | 83 | 0 | 1 |
| [targeting-system.ts](../shared/game/systems/targeting-system.ts) | 99 | 0 | 1 |
| [visibility.ts](../shared/game/systems/visibility.ts) | 41 | 1 | 1 |
| [vision-wave-purge.ts](../shared/game/systems/vision-wave-purge.ts) | 43 | 0 | 1 |
| [weapon-cycle.ts](../shared/game/systems/weapon-cycle.ts) | 56 | 1 | 1 |

## `shared/protocol`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [battle-state.types.ts](../shared/protocol/battle-state.types.ts) | 218 | 0 | 0 |
| [match-actions.ts](../shared/protocol/match-actions.ts) | 107 | 0 | 5 |
| [room-formats.ts](../shared/protocol/room-formats.ts) | 244 | 1 | 8 |
| [ruleset-version.ts](../shared/protocol/ruleset-version.ts) | 24 | 0 | 7 |

## `src`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [auth-callback.ts](../src/auth-callback.ts) | 44 | 1 | 1 |
| [changelog.ts](../src/changelog.ts) | 108 | 4 | 0 |
| [character-presentation.ts](../src/character-presentation.ts) | 56 | 2 | 6 |
| [character-select.ts](../src/character-select.ts) | 1435 | 6 | 2 |
| [confirm-dialog.ts](../src/confirm-dialog.ts) | 81 | 0 | 2 |
| [credits.ts](../src/credits.ts) | 95 | 3 | 1 |
| [custom-select.ts](../src/custom-select.ts) | 242 | 0 | 4 |
| [debug.ts](../src/debug.ts) | 2045 | 10 | 0 |
| [deployment.ts](../src/deployment.ts) | 10 | 0 | 7 |
| [guide.ts](../src/guide.ts) | 122 | 3 | 1 |
| [i18n.ts](../src/i18n.ts) | 380 | 3 | 34 |
| [identity.ts](../src/identity.ts) | 250 | 1 | 5 |
| [interaction-feedback.ts](../src/interaction-feedback.ts) | 82 | 0 | 1 |
| [main.ts](../src/main.ts) | 61 | 9 | 0 |
| [menu-hero.ts](../src/menu-hero.ts) | 197 | 0 | 2 |
| [menu.ts](../src/menu.ts) | 194 | 8 | 1 |
| [mobile.ts](../src/mobile.ts) | 33 | 0 | 8 |
| [online.ts](../src/online.ts) | 2721 | 39 | 0 |
| [profile-view.ts](../src/profile-view.ts) | 197 | 6 | 1 |
| [profile.ts](../src/profile.ts) | 231 | 3 | 8 |
| [router.ts](../src/router.ts) | 139 | 1 | 1 |
| [ship-destruction-effects.ts](../src/ship-destruction-effects.ts) | 144 | 0 | 5 |
| [solo-setup.ts](../src/solo-setup.ts) | 175 | 5 | 1 |
| [solo.ts](../src/solo.ts) | 1631 | 29 | 0 |
| [starfield.ts](../src/starfield.ts) | 89 | 0 | 8 |
| [statistics-client.ts](../src/statistics-client.ts) | 170 | 5 | 3 |
| [statistics.ts](../src/statistics.ts) | 242 | 6 | 0 |
| [tutorial.ts](../src/tutorial.ts) | 562 | 2 | 1 |

## `src/battle`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [action-transport.ts](../src/battle/action-transport.ts) | 65 | 1 | 2 |
| [battle-view.ts](../src/battle/battle-view.ts) | 787 | 3 | 10 |
| [bunny-haruhi-view.ts](../src/battle/bunny-haruhi-view.ts) | 106 | 5 | 3 |
| [camera.ts](../src/battle/camera.ts) | 273 | 4 | 2 |
| [canvas-resolution.ts](../src/battle/canvas-resolution.ts) | 50 | 1 | 1 |
| [command-panel.ts](../src/battle/command-panel.ts) | 144 | 5 | 1 |
| [cooldown-progress.ts](../src/battle/cooldown-progress.ts) | 163 | 0 | 1 |
| [director-camera.ts](../src/battle/director-camera.ts) | 113 | 2 | 2 |
| [hud.ts](../src/battle/hud.ts) | 528 | 8 | 2 |
| [input.ts](../src/battle/input.ts) | 28 | 2 | 2 |
| [native-webgl-renderer.ts](../src/battle/native-webgl-renderer.ts) | 210 | 3 | 3 |
| [native-webgl-visual-fixture.ts](../src/battle/native-webgl-visual-fixture.ts) | 313 | 3 | 1 |
| [render.ts](../src/battle/render.ts) | 1389 | 15 | 4 |
| [render.types.ts](../src/battle/render.types.ts) | 35 | 0 | 0 |
| [scout-joystick.ts](../src/battle/scout-joystick.ts) | 307 | 0 | 2 |
| [ship-selection.ts](../src/battle/ship-selection.ts) | 30 | 0 | 4 |
| [state-interpolation.ts](../src/battle/state-interpolation.ts) | 464 | 3 | 2 |
| [status-effect-timing.ts](../src/battle/status-effect-timing.ts) | 28 | 0 | 2 |
| [status-effects.ts](../src/battle/status-effects.ts) | 175 | 2 | 4 |
| [template.ts](../src/battle/template.ts) | 220 | 3 | 2 |
| [throttle.ts](../src/battle/throttle.ts) | 75 | 2 | 3 |

## `src/battle/render`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [bunny-haruhi.ts](../src/battle/render/bunny-haruhi.ts) | 102 | 2 | 1 |
| [haruhi-hero-power.ts](../src/battle/render/haruhi-hero-power.ts) | 192 | 0 | 1 |
| [koizumi-barrier.ts](../src/battle/render/koizumi-barrier.ts) | 550 | 0 | 1 |
| [koizumi-orb.ts](../src/battle/render/koizumi-orb.ts) | 162 | 0 | 1 |
| [radar.ts](../src/battle/render/radar.ts) | 372 | 4 | 1 |
| [shamisen-hunt.ts](../src/battle/render/shamisen-hunt.ts) | 189 | 1 | 1 |
| [vision-wave.ts](../src/battle/render/vision-wave.ts) | 111 | 2 | 1 |

## `src/battle/webgl`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [color.ts](../src/battle/webgl/color.ts) | 143 | 0 | 2 |
| [driver.ts](../src/battle/webgl/driver.ts) | 790 | 0 | 3 |
| [fixture-page.ts](../src/battle/webgl/fixture-page.ts) | 27 | 2 | 0 |
| [geometry.ts](../src/battle/webgl/geometry.ts) | 360 | 0 | 1 |
| [matrix.ts](../src/battle/webgl/matrix.ts) | 54 | 0 | 2 |
| [native-context.ts](../src/battle/webgl/native-context.ts) | 956 | 6 | 1 |
| [projectile-batch.ts](../src/battle/webgl/projectile-batch.ts) | 170 | 3 | 1 |
| [text-cache.ts](../src/battle/webgl/text-cache.ts) | 340 | 0 | 1 |

## `src/changelog`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [entries.ts](../src/changelog/entries.ts) | 864 | 0 | 1 |
| [meta.ts](../src/changelog/meta.ts) | 4 | 1 | 1 |

## `src/character-select`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [portraits.ts](../src/character-select/portraits.ts) | 387 | 2 | 5 |
| [skill-details.ts](../src/character-select/skill-details.ts) | 146 | 2 | 1 |
| [skill-presentation.ts](../src/character-select/skill-presentation.ts) | 210 | 9 | 1 |

## `src/i18n`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [bunny-haruhi-text.ts](../src/i18n/bunny-haruhi-text.ts) | 95 | 0 | 3 |
| [catalog.ts](../src/i18n/catalog.ts) | 21 | 4 | 1 |
| [character-text.ts](../src/i18n/character-text.ts) | 204 | 0 | 1 |
| [messages-en.ts](../src/i18n/messages-en.ts) | 1054 | 1 | 1 |
| [messages-ja.ts](../src/i18n/messages-ja.ts) | 1057 | 1 | 1 |

## `src/online`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [connection-target.ts](../src/online/connection-target.ts) | 65 | 0 | 2 |
| [lobby-view.ts](../src/online/lobby-view.ts) | 625 | 3 | 1 |
| [profile-controller.ts](../src/online/profile-controller.ts) | 160 | 5 | 1 |
| [result-view.ts](../src/online/result-view.ts) | 391 | 4 | 1 |
| [room-readiness.ts](../src/online/room-readiness.ts) | 398 | 3 | 4 |
| [snapshot-transport.ts](../src/online/snapshot-transport.ts) | 554 | 8 | 1 |
| [spectator-view.ts](../src/online/spectator-view.ts) | 660 | 6 | 1 |
| [state-sync.ts](../src/online/state-sync.ts) | 371 | 4 | 1 |
| [throttle-command-state.ts](../src/online/throttle-command-state.ts) | 86 | 1 | 1 |
| [tournament-view.ts](../src/online/tournament-view.ts) | 315 | 3 | 1 |

## `src/solo`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [session.ts](../src/solo/session.ts) | 97 | 5 | 1 |
