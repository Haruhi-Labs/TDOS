# 架构模块索引

源码基线 `818b1de`（生成时工作树）。共 279 个 JS/TS 模块，范围为 `shared`、`server`、`src`。样式、素材、测试、发布脚本不在此索引中。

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
| [game-core.js](../shared/game-core.js) | 46 | 8 | 3 |
| [game-version.ts](../shared/game-version.ts) | 15 | 0 | 7 |
| [network-patch.ts](../shared/network-patch.ts) | 266 | 0 | 3 |
| [statistics-version.ts](../shared/statistics-version.ts) | 19 | 1 | 2 |

## `shared/data`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [plain-data.js](../shared/data/plain-data.js) | 26 | 0 | 28 |
| [readonly-id-set.js](../shared/data/readonly-id-set.js) | 14 | 0 | 4 |

## `shared/game/adapters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [aircraft-port.js](../shared/game/adapters/aircraft-port.js) | 28 | 2 | 1 |
| [beam-port.js](../shared/game/adapters/beam-port.js) | 76 | 4 | 1 |
| [collision-port.js](../shared/game/adapters/collision-port.js) | 21 | 0 | 1 |
| [combat-targets.js](../shared/game/adapters/combat-targets.js) | 95 | 0 | 1 |
| [fire-control.js](../shared/game/adapters/fire-control.js) | 54 | 1 | 1 |
| [formation-port.js](../shared/game/adapters/formation-port.js) | 34 | 0 | 1 |
| [navigation-port.js](../shared/game/adapters/navigation-port.js) | 42 | 0 | 1 |
| [ship-combat-port.js](../shared/game/adapters/ship-combat-port.js) | 50 | 4 | 1 |
| [team-skill-port.js](../shared/game/adapters/team-skill-port.js) | 62 | 6 | 1 |
| [visibility-port.js](../shared/game/adapters/visibility-port.js) | 18 | 1 | 1 |

## `shared/game/ai`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [actions.js](../shared/game/ai/actions.js) | 58 | 1 | 3 |
| [bot-controller.js](../shared/game/ai/bot-controller.js) | 60 | 1 | 2 |

## `shared/game/ai/bridge`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [action-port.js](../shared/game/ai/bridge/action-port.js) | 150 | 4 | 2 |
| [fleet-port.js](../shared/game/ai/bridge/fleet-port.js) | 25 | 2 | 1 |
| [fleet-runner.js](../shared/game/ai/bridge/fleet-runner.js) | 24 | 3 | 1 |
| [observation.js](../shared/game/ai/bridge/observation.js) | 663 | 7 | 3 |
| [runner.js](../shared/game/ai/bridge/runner.js) | 52 | 4 | 1 |

## `shared/game/ai/params`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [default.js](../shared/game/ai/params/default.js) | 719 | 0 | 1 |
| [difficulty.js](../shared/game/ai/params/difficulty.js) | 57 | 0 | 6 |
| [index.js](../shared/game/ai/params/index.js) | 161 | 3 | 2 |
| [presets.js](../shared/game/ai/params/presets.js) | 16 | 0 | 1 |

## `shared/game/ai/policy`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [commands.js](../shared/game/ai/policy/commands.js) | 38 | 1 | 1 |
| [debug-state.js](../shared/game/ai/policy/debug-state.js) | 287 | 1 | 1 |
| [fact-calculations.js](../shared/game/ai/policy/fact-calculations.js) | 45 | 3 | 1 |
| [observation-view.js](../shared/game/ai/policy/observation-view.js) | 159 | 1 | 8 |
| [policy-inputs.js](../shared/game/ai/policy/policy-inputs.js) | 66 | 0 | 1 |
| [policy-program.js](../shared/game/ai/policy/policy-program.js) | 115 | 13 | 1 |
| [rule-policy.js](../shared/game/ai/policy/rule-policy.js) | 638 | 11 | 1 |
| [view.js](../shared/game/ai/policy/view.js) | 57 | 2 | 1 |

## `shared/game/ai/policy/algorithms`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [evaluation.js](../shared/game/ai/policy/algorithms/evaluation.js) | 301 | 3 | 12 |
| [geometry.js](../shared/game/ai/policy/algorithms/geometry.js) | 57 | 2 | 3 |
| [mode.js](../shared/game/ai/policy/algorithms/mode.js) | 187 | 1 | 1 |

## `shared/game/ai/policy/characters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [asakura.js](../shared/game/ai/policy/characters/asakura.js) | 130 | 3 | 1 |
| [bunny-haruhi.js](../shared/game/ai/policy/characters/bunny-haruhi.js) | 9 | 1 | 1 |
| [decision-view.js](../shared/game/ai/policy/characters/decision-view.js) | 10 | 1 | 2 |
| [future1096.js](../shared/game/ai/policy/characters/future1096.js) | 60 | 2 | 1 |
| [haruhi.js](../shared/game/ai/policy/characters/haruhi.js) | 47 | 3 | 1 |
| [index.js](../shared/game/ai/policy/characters/index.js) | 32 | 10 | 4 |
| [koizumi.js](../shared/game/ai/policy/characters/koizumi.js) | 28 | 1 | 1 |
| [kyon.js](../shared/game/ai/policy/characters/kyon.js) | 9 | 0 | 1 |
| [shamisen.js](../shared/game/ai/policy/characters/shamisen.js) | 19 | 0 | 1 |
| [tsuruya.js](../shared/game/ai/policy/characters/tsuruya.js) | 21 | 0 | 1 |
| [yuki.js](../shared/game/ai/policy/characters/yuki.js) | 11 | 0 | 1 |

## `shared/game/ai/policy/fleet`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [compatibility.js](../shared/game/ai/policy/fleet/compatibility.js) | 7 | 1 | 3 |
| [controller.js](../shared/game/ai/policy/fleet/controller.js) | 28 | 4 | 1 |
| [formation.js](../shared/game/ai/policy/fleet/formation.js) | 76 | 3 | 2 |
| [model.js](../shared/game/ai/policy/fleet/model.js) | 22 | 2 | 1 |
| [network.js](../shared/game/ai/policy/fleet/network.js) | 44 | 1 | 1 |
| [orders.js](../shared/game/ai/policy/fleet/orders.js) | 236 | 5 | 1 |
| [selected.js](../shared/game/ai/policy/fleet/selected.js) | 32 | 2 | 1 |
| [sensing.js](../shared/game/ai/policy/fleet/sensing.js) | 112 | 1 | 3 |

## `shared/game/ai/policy/heuristics`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [context.js](../shared/game/ai/policy/heuristics/context.js) | 321 | 4 | 1 |
| [detached.js](../shared/game/ai/policy/heuristics/detached.js) | 403 | 3 | 1 |
| [energy.js](../shared/game/ai/policy/heuristics/energy.js) | 91 | 1 | 1 |
| [movement.js](../shared/game/ai/policy/heuristics/movement.js) | 605 | 7 | 1 |
| [scout.js](../shared/game/ai/policy/heuristics/scout.js) | 144 | 3 | 1 |
| [skills.js](../shared/game/ai/policy/heuristics/skills.js) | 167 | 5 | 1 |
| [split.js](../shared/game/ai/policy/heuristics/split.js) | 105 | 3 | 1 |
| [targets.js](../shared/game/ai/policy/heuristics/targets.js) | 380 | 2 | 1 |

## `shared/game/ai/policy/state`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [belief.js](../shared/game/ai/policy/state/belief.js) | 248 | 2 | 1 |
| [intel-tracker.js](../shared/game/ai/policy/state/intel-tracker.js) | 694 | 6 | 1 |
| [search-navigation.js](../shared/game/ai/policy/state/search-navigation.js) | 75 | 2 | 1 |
| [skill-decision-cycle.js](../shared/game/ai/policy/state/skill-decision-cycle.js) | 122 | 2 | 1 |

## `shared/game/ai/policy/tactics`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [bunny-stage.js](../shared/game/ai/policy/tactics/bunny-stage.js) | 57 | 3 | 3 |
| [character-counterplay.js](../shared/game/ai/policy/tactics/character-counterplay.js) | 522 | 2 | 5 |
| [shamisen-hunt.js](../shared/game/ai/policy/tactics/shamisen-hunt.js) | 367 | 2 | 3 |
| [yuki-scout.js](../shared/game/ai/policy/tactics/yuki-scout.js) | 379 | 3 | 1 |

## `shared/game/characters`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [catalog.js](../shared/game/characters/catalog.js) | 279 | 2 | 40 |

## `shared/game/characters/abilities`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [attribute-evaluation.js](../shared/game/characters/abilities/attribute-evaluation.js) | 61 | 6 | 1 |
| [attribute-facts.js](../shared/game/characters/abilities/attribute-facts.js) | 58 | 4 | 1 |
| [character-rules.js](../shared/game/characters/abilities/character-rules.js) | 46 | 4 | 1 |

## `shared/game/characters/asakura`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/asakura/extension.js) | 49 | 4 | 1 |
| [vision-wave-port.js](../shared/game/characters/asakura/vision-wave-port.js) | 45 | 1 | 1 |
| [vision-wave.js](../shared/game/characters/asakura/vision-wave.js) | 123 | 2 | 4 |

## `shared/game/characters/assembly`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [active-skills.js](../shared/game/characters/assembly/active-skills.js) | 7 | 2 | 1 |
| [character-assembly.js](../shared/game/characters/assembly/character-assembly.js) | 16 | 6 | 2 |
| [character-battle.js](../shared/game/characters/assembly/character-battle.js) | 13 | 2 | 1 |
| [character-team.js](../shared/game/characters/assembly/character-team.js) | 22 | 2 | 1 |
| [common.js](../shared/game/characters/assembly/common.js) | 42 | 4 | 1 |
| [extension-contract.js](../shared/game/characters/assembly/extension-contract.js) | 119 | 0 | 8 |
| [registry.js](../shared/game/characters/assembly/registry.js) | 17 | 10 | 8 |
| [ship-effects.js](../shared/game/characters/assembly/ship-effects.js) | 29 | 2 | 1 |

## `shared/game/characters/bunny-haruhi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [companion-rules.js](../shared/game/characters/bunny-haruhi/companion-rules.js) | 164 | 1 | 4 |
| [companion-runtime.js](../shared/game/characters/bunny-haruhi/companion-runtime.js) | 217 | 2 | 6 |
| [config.js](../shared/game/characters/bunny-haruhi/config.js) | 55 | 0 | 12 |
| [extension.js](../shared/game/characters/bunny-haruhi/extension.js) | 74 | 8 | 1 |
| [form-port.js](../shared/game/characters/bunny-haruhi/form-port.js) | 105 | 9 | 5 |
| [form-runtime.js](../shared/game/characters/bunny-haruhi/form-runtime.js) | 53 | 2 | 1 |
| [projection.js](../shared/game/characters/bunny-haruhi/projection.js) | 154 | 9 | 1 |
| [rules.js](../shared/game/characters/bunny-haruhi/rules.js) | 314 | 3 | 7 |
| [stage-port.js](../shared/game/characters/bunny-haruhi/stage-port.js) | 104 | 2 | 3 |
| [stage-runtime.js](../shared/game/characters/bunny-haruhi/stage-runtime.js) | 110 | 1 | 1 |
| [support.js](../shared/game/characters/bunny-haruhi/support.js) | 42 | 2 | 5 |
| [view-params.js](../shared/game/characters/bunny-haruhi/view-params.js) | 28 | 2 | 4 |

## `shared/game/characters/future1096`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/future1096/extension.js) | 27 | 2 | 1 |
| [flagship-form.js](../shared/game/characters/future1096/flagship-form.js) | 44 | 0 | 3 |
| [form-port.js](../shared/game/characters/future1096/form-port.js) | 15 | 1 | 1 |

## `shared/game/characters/haruhi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/haruhi/extension.js) | 84 | 10 | 1 |
| [flagship-port.js](../shared/game/characters/haruhi/flagship-port.js) | 26 | 4 | 1 |
| [flagship-runtime.js](../shared/game/characters/haruhi/flagship-runtime.js) | 38 | 1 | 1 |
| [flagship.js](../shared/game/characters/haruhi/flagship.js) | 109 | 3 | 8 |
| [hero-power-runtime.js](../shared/game/characters/haruhi/hero-power-runtime.js) | 25 | 2 | 1 |
| [hero-power.js](../shared/game/characters/haruhi/hero-power.js) | 210 | 1 | 4 |
| [support.js](../shared/game/characters/haruhi/support.js) | 159 | 2 | 10 |

## `shared/game/characters/interactions`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [character-contacts.js](../shared/game/characters/interactions/character-contacts.js) | 132 | 9 | 3 |
| [character-launch.js](../shared/game/characters/interactions/character-launch.js) | 45 | 3 | 3 |
| [projectile-phase.js](../shared/game/characters/interactions/projectile-phase.js) | 107 | 6 | 1 |
| [ship-destruction.js](../shared/game/characters/interactions/ship-destruction.js) | 22 | 2 | 1 |
| [support-conversion.js](../shared/game/characters/interactions/support-conversion.js) | 53 | 3 | 1 |

## `shared/game/characters/koizumi`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [barrier.js](../shared/game/characters/koizumi/barrier.js) | 368 | 2 | 5 |
| [extension.js](../shared/game/characters/koizumi/extension.js) | 53 | 3 | 1 |
| [orb.js](../shared/game/characters/koizumi/orb.js) | 395 | 2 | 3 |

## `shared/game/characters/kyon`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/kyon/extension.js) | 39 | 1 | 1 |

## `shared/game/characters/shamisen`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [claw.js](../shared/game/characters/shamisen/claw.js) | 78 | 1 | 1 |
| [extension.js](../shared/game/characters/shamisen/extension.js) | 66 | 4 | 1 |
| [hunt.js](../shared/game/characters/shamisen/hunt.js) | 90 | 1 | 5 |

## `shared/game/characters/tsuruya`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/tsuruya/extension.js) | 31 | 2 | 1 |
| [sponsor-effect.js](../shared/game/characters/tsuruya/sponsor-effect.js) | 29 | 0 | 1 |
| [sponsor-port.js](../shared/game/characters/tsuruya/sponsor-port.js) | 18 | 1 | 1 |

## `shared/game/characters/yuki`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [extension.js](../shared/game/characters/yuki/extension.js) | 37 | 2 | 1 |
| [radar-port.js](../shared/game/characters/yuki/radar-port.js) | 40 | 1 | 1 |
| [radar-runtime.js](../shared/game/characters/yuki/radar-runtime.js) | 114 | 2 | 1 |

## `shared/game/foundation`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [constants.js](../shared/game/foundation/constants.js) | 9 | 0 | 25 |
| [math.js](../shared/game/foundation/math.js) | 139 | 1 | 61 |
| [rng.js](../shared/game/foundation/rng.js) | 55 | 0 | 12 |

## `shared/game/model`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [burst.js](../shared/game/model/burst.js) | 31 | 1 | 1 |
| [floating-text.js](../shared/game/model/floating-text.js) | 47 | 2 | 1 |
| [model-support.js](../shared/game/model/model-support.js) | 259 | 3 | 19 |
| [projectile.js](../shared/game/model/projectile.js) | 144 | 4 | 1 |
| [scout.js](../shared/game/model/scout.js) | 315 | 3 | 2 |
| [ship.js](../shared/game/model/ship.js) | 578 | 14 | 1 |
| [team.js](../shared/game/model/team.js) | 509 | 21 | 1 |
| [wingman.js](../shared/game/model/wingman.js) | 189 | 2 | 1 |

## `shared/game/projection`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [battle-state.js](../shared/game/projection/battle-state.js) | 172 | 4 | 1 |
| [projection-order.js](../shared/game/projection/projection-order.js) | 15 | 0 | 3 |
| [ship-projection.js](../shared/game/projection/ship-projection.js) | 52 | 4 | 1 |
| [status-effect-definitions.js](../shared/game/projection/status-effect-definitions.js) | 50 | 0 | 4 |
| [status-effects.js](../shared/game/projection/status-effects.js) | 29 | 3 | 2 |
| [team-projection.js](../shared/game/projection/team-projection.js) | 39 | 4 | 1 |

## `shared/game/rules`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [combat-rules.js](../shared/game/rules/combat-rules.js) | 33 | 0 | 15 |
| [contact-geometry.js](../shared/game/rules/contact-geometry.js) | 89 | 1 | 6 |
| [damage.js](../shared/game/rules/damage.js) | 26 | 0 | 7 |
| [side-outcome.js](../shared/game/rules/side-outcome.js) | 272 | 1 | 7 |
| [team-relations.js](../shared/game/rules/team-relations.js) | 114 | 0 | 6 |
| [throttle.js](../shared/game/rules/throttle.js) | 53 | 0 | 12 |

## `shared/game/runtime`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [action-dispatcher.js](../shared/game/runtime/action-dispatcher.js) | 90 | 1 | 3 |
| [battle-mode.js](../shared/game/runtime/battle-mode.js) | 285 | 6 | 1 |
| [battle-runtime.js](../shared/game/runtime/battle-runtime.js) | 517 | 26 | 1 |
| [fixed-step-clock.js](../shared/game/runtime/fixed-step-clock.js) | 49 | 1 | 2 |
| [fleet-registry.js](../shared/game/runtime/fleet-registry.js) | 268 | 2 | 1 |
| [match-feedback.js](../shared/game/runtime/match-feedback.js) | 55 | 2 | 1 |
| [match-simulation.js](../shared/game/runtime/match-simulation.js) | 33 | 4 | 2 |
| [match-telemetry.js](../shared/game/runtime/match-telemetry.js) | 122 | 1 | 1 |
| [match-topology.js](../shared/game/runtime/match-topology.js) | 297 | 5 | 2 |
| [simulation-time.js](../shared/game/runtime/simulation-time.js) | 15 | 2 | 1 |

## `shared/game/systems`

| 模块 | 行数 | 静态出边 | 范围内入边 |
| --- | ---: | ---: | ---: |
| [aircraft-operations.js](../shared/game/systems/aircraft-operations.js) | 139 | 1 | 1 |
| [beam-system.js](../shared/game/systems/beam-system.js) | 121 | 1 | 1 |
| [collision-system.js](../shared/game/systems/collision-system.js) | 58 | 1 | 3 |
| [expanding-wave.js](../shared/game/systems/expanding-wave.js) | 50 | 1 | 2 |
| [fleet-formation.js](../shared/game/systems/fleet-formation.js) | 181 | 0 | 1 |
| [fleet-roster.js](../shared/game/systems/fleet-roster.js) | 33 | 0 | 1 |
| [hull-damage.js](../shared/game/systems/hull-damage.js) | 25 | 1 | 1 |
| [projectile-system.js](../shared/game/systems/projectile-system.js) | 39 | 0 | 1 |
| [ship-navigation.js](../shared/game/systems/ship-navigation.js) | 362 | 3 | 1 |
| [ship-status.js](../shared/game/systems/ship-status.js) | 30 | 0 | 1 |
| [skill-cycle.js](../shared/game/systems/skill-cycle.js) | 54 | 0 | 1 |
| [targeting-system.js](../shared/game/systems/targeting-system.js) | 92 | 0 | 1 |
| [visibility.js](../shared/game/systems/visibility.js) | 32 | 1 | 1 |
| [vision-wave-purge.js](../shared/game/systems/vision-wave-purge.js) | 32 | 0 | 1 |
| [weapon-cycle.js](../shared/game/systems/weapon-cycle.js) | 30 | 1 | 1 |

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
| [debug.js](../src/debug.js) | 1992 | 10 | 0 |
| [deployment.ts](../src/deployment.ts) | 10 | 0 | 7 |
| [guide.ts](../src/guide.ts) | 122 | 3 | 1 |
| [i18n.ts](../src/i18n.ts) | 380 | 3 | 34 |
| [identity.ts](../src/identity.ts) | 250 | 1 | 5 |
| [interaction-feedback.ts](../src/interaction-feedback.ts) | 82 | 0 | 1 |
| [main.js](../src/main.js) | 61 | 9 | 0 |
| [menu-hero.ts](../src/menu-hero.ts) | 197 | 0 | 2 |
| [menu.ts](../src/menu.ts) | 194 | 8 | 1 |
| [mobile.ts](../src/mobile.ts) | 33 | 0 | 8 |
| [online.js](../src/online.js) | 2638 | 39 | 0 |
| [profile-view.ts](../src/profile-view.ts) | 197 | 6 | 1 |
| [profile.ts](../src/profile.ts) | 231 | 3 | 8 |
| [router.js](../src/router.js) | 121 | 1 | 1 |
| [ship-destruction-effects.ts](../src/ship-destruction-effects.ts) | 144 | 0 | 5 |
| [solo-setup.ts](../src/solo-setup.ts) | 175 | 5 | 1 |
| [solo.js](../src/solo.js) | 1583 | 29 | 0 |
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
| [session.js](../src/solo/session.js) | 88 | 5 | 1 |
