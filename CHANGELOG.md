# Changelog

## [1.0.0](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.13.0...v1.0.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* only the bridge of c123-server 2.x can feed this version. In production the service does not start without MASTER_PASSWORDS. The first start migrates the database for good: make the backup of docs/RUNBOOK.md, "Deploy to production", before it.
* **server:** the legacy /api/v1 routes and the WebSocket are gone; events are created and administered through /admin/v1.

### Features

* **client:** a running value from a read starts frozen; no on-course panel unless live ([#331](https://github.com/OpenCanoeTiming/c123-live-mini/issues/331)) ([5e495ef](https://github.com/OpenCanoeTiming/c123-live-mini/commit/5e495ef5b15315241f9d8d9d8143e1c9bf843b71))
* **client:** admin page chooses an existing organiser, edits organiser name and birth-date setting ([#357](https://github.com/OpenCanoeTiming/c123-live-mini/issues/357)) ([89bd6ee](https://github.com/OpenCanoeTiming/c123-live-mini/commit/89bd6eeb3fe6bbb0355e39d4db473e75cba29221))
* **client:** admin page for creating and configuring events ([#344](https://github.com/OpenCanoeTiming/c123-live-mini/issues/344)) ([e787724](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e787724be78c2e5ff018f1323ad4c00bf767d489))
* **client:** both start times in the start list and one programme row per run ([#355](https://github.com/OpenCanoeTiming/c123-live-mini/issues/355)) ([#358](https://github.com/OpenCanoeTiming/c123-live-mini/issues/358)) ([194d2ba](https://github.com/OpenCanoeTiming/c123-live-mini/commit/194d2ba1ad070bb731ee2a7a4180d3b05f40a99a))
* **client:** delete the legacy client path ([#300](https://github.com/OpenCanoeTiming/c123-live-mini/issues/300)) ([#333](https://github.com/OpenCanoeTiming/c123-live-mini/issues/333)) ([ed566d4](https://github.com/OpenCanoeTiming/c123-live-mini/commit/ed566d45c91d20dfcc9b453ececaa8ba32e65eb0))
* **client:** event store with per-field deltas, tier-3 harness and the first synthetic fixture ([#311](https://github.com/OpenCanoeTiming/c123-live-mini/issues/311)) ([85b7a46](https://github.com/OpenCanoeTiming/c123-live-mini/commit/85b7a4651b3dcdbf9864dac0ebfcec3f0ccf94f8))
* **client:** every text of the public site comes from one Czech catalogue ([#381](https://github.com/OpenCanoeTiming/c123-live-mini/issues/381)) ([e32d307](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e32d30798a3ff33bf3ab14f9b9bafc93a9a787b8))
* **client:** filter the results and the start list by club ([#387](https://github.com/OpenCanoeTiming/c123-live-mini/issues/387)) ([19abbf7](https://github.com/OpenCanoeTiming/c123-live-mini/commit/19abbf706527f16df961abe58f66653bbfdc0ae0))
* **client:** five languages, chosen by the browser or a pill in the header ([#11](https://github.com/OpenCanoeTiming/c123-live-mini/issues/11), part 1) ([#390](https://github.com/OpenCanoeTiming/c123-live-mini/issues/390)) ([c176b44](https://github.com/OpenCanoeTiming/c123-live-mini/commit/c176b44546ff379aca1477f7f9c4eafa465fd94d))
* **client:** live switch, the site runs on the new API ([#323](https://github.com/OpenCanoeTiming/c123-live-mini/issues/323)) ([71cdd3d](https://github.com/OpenCanoeTiming/c123-live-mini/commit/71cdd3d9be654cf469543c01aa121d578c6b7c70))
* **client:** no age on a running value from a read ([#345](https://github.com/OpenCanoeTiming/c123-live-mini/issues/345)) ([e091abd](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e091abdc2e4a80f7a7b37404a6c6d16b76440398))
* **client:** on course, the running time and favourites from the store ([#321](https://github.com/OpenCanoeTiming/c123-live-mini/issues/321)) ([afbe6cc](https://github.com/OpenCanoeTiming/c123-live-mini/commit/afbe6ccfa1c19f2ad47de503e0cc9788ff085efb))
* **client:** public transport with the stream handshake, liveness and error codes ([#315](https://github.com/OpenCanoeTiming/c123-live-mini/issues/315)) ([3eb5764](https://github.com/OpenCanoeTiming/c123-live-mini/commit/3eb576493761a9c2b0fb7e7c6af2d44f7e0a0379))
* **client:** redesign on rvp-design-system 2.1, all features kept ([#273](https://github.com/OpenCanoeTiming/c123-live-mini/issues/273)) ([48e6254](https://github.com/OpenCanoeTiming/c123-live-mini/commit/48e62541f30eebb25b839466bae5a5b8c054a813))
* **client:** refused and reconnecting phones spread their waits ([#396](https://github.com/OpenCanoeTiming/c123-live-mini/issues/396), part 1) ([#398](https://github.com/OpenCanoeTiming/c123-live-mini/issues/398)) ([5c64fc0](https://github.com/OpenCanoeTiming/c123-live-mini/commit/5c64fc0bae6b27aec8ad78cf7ea6223c75a60c47))
* **client:** restore what the site did before M5; the admin page says when details are not saved ([#349](https://github.com/OpenCanoeTiming/c123-live-mini/issues/349)) ([#353](https://github.com/OpenCanoeTiming/c123-live-mini/issues/353)) ([15b8eb0](https://github.com/OpenCanoeTiming/c123-live-mini/commit/15b8eb0a5ebcc6f3afabb78f4b4ad00180fa2ad6))
* **client:** results, run detail and start list of the open race from the store ([#320](https://github.com/OpenCanoeTiming/c123-live-mini/issues/320)) ([0eddc93](https://github.com/OpenCanoeTiming/c123-live-mini/commit/0eddc93ca52776bbf5007b0d86591bb72101b6d1))
* **client:** store removals, reset to another event and event-tagged input ([#312](https://github.com/OpenCanoeTiming/c123-live-mini/issues/312)) ([7f1e6c8](https://github.com/OpenCanoeTiming/c123-live-mini/commit/7f1e6c8484f2a58a13235cb7dcb0ea58d467fe43))
* **client:** take design system 2.3.0 for the upstream gate arrow ([#389](https://github.com/OpenCanoeTiming/c123-live-mini/issues/389)) ([db410e5](https://github.com/OpenCanoeTiming/c123-live-mini/commit/db410e53fd9b71ec2521df40465f961a00c94a42))
* **client:** take design system 2.3.2 for the running time written straight into its text node ([#404](https://github.com/OpenCanoeTiming/c123-live-mini/issues/404)) ([#408](https://github.com/OpenCanoeTiming/c123-live-mini/issues/408)) ([493e39a](https://github.com/OpenCanoeTiming/c123-live-mini/commit/493e39a9dbbc61d46954a7ca327f1dbbc22a52cf))
* **client:** take design system 2.4.1 for the digits written once ([#404](https://github.com/OpenCanoeTiming/c123-live-mini/issues/404)) ([#413](https://github.com/OpenCanoeTiming/c123-live-mini/issues/413)) ([2fdccd9](https://github.com/OpenCanoeTiming/c123-live-mini/commit/2fdccd99287f775d8732991ad2fe7b8a2839918f))
* **client:** the design system's words follow the language ([#11](https://github.com/OpenCanoeTiming/c123-live-mini/issues/11), part 2) ([#391](https://github.com/OpenCanoeTiming/c123-live-mini/issues/391)) ([255db30](https://github.com/OpenCanoeTiming/c123-live-mini/commit/255db30245037e6c80c24066e316452267195831))
* **client:** the page reads only what it shows ([#402](https://github.com/OpenCanoeTiming/c123-live-mini/issues/402)) ([2e2bc38](https://github.com/OpenCanoeTiming/c123-live-mini/commit/2e2bc38457dc94936b458bd43cbed04e56311f99))
* **client:** walking skeleton of the calendar and an event's navigation from a fixture ([#317](https://github.com/OpenCanoeTiming/c123-live-mini/issues/317)) ([f06dc7b](https://github.com/OpenCanoeTiming/c123-live-mini/commit/f06dc7beaeffd1ab79f87729576d55b2ccdf311f))
* **live:** cap open public streams and drop a slow reader ([#377](https://github.com/OpenCanoeTiming/c123-live-mini/issues/377)) ([#384](https://github.com/OpenCanoeTiming/c123-live-mini/issues/384)) ([8f962d9](https://github.com/OpenCanoeTiming/c123-live-mini/commit/8f962d9dbec0adbc91701b2325cd404597f533fa))
* **live:** limit public reads and bad ingest keys per client address ([#383](https://github.com/OpenCanoeTiming/c123-live-mini/issues/383)) ([e177bc8](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e177bc802d24b1db9252aa6360d116b5c49ca51b))
* **live:** limits sized for a crowd behind one address ([#400](https://github.com/OpenCanoeTiming/c123-live-mini/issues/400)) ([a992bc2](https://github.com/OpenCanoeTiming/c123-live-mini/commit/a992bc22caa5cc40686cd1da4d914bcb6bc26c3f)), refs [#396](https://github.com/OpenCanoeTiming/c123-live-mini/issues/396)
* **scripts:** load a finished event from its final XML ([#378](https://github.com/OpenCanoeTiming/c123-live-mini/issues/378)) ([#386](https://github.com/OpenCanoeTiming/c123-live-mini/issues/386)) ([79eff34](https://github.com/OpenCanoeTiming/c123-live-mini/commit/79eff341906e00628db700f2817a24319907d69e))
* **scripts:** the texts of the site as a table for proof-reading, and a way back ([#11](https://github.com/OpenCanoeTiming/c123-live-mini/issues/11), part 3) ([#392](https://github.com/OpenCanoeTiming/c123-live-mini/issues/392)) ([4171712](https://github.com/OpenCanoeTiming/c123-live-mini/commit/417171258418e3fe168fe975efb4fea82c5a78e3))
* **server:** calendar GET /public/events on the injected Clock ([#319](https://github.com/OpenCanoeTiming/c123-live-mini/issues/319)) ([a3a746e](https://github.com/OpenCanoeTiming/c123-live-mini/commit/a3a746e7bf527017f95f69d23202fd936e02e2d1))
* **server:** events and their keys over HTTP with the master credential ([#339](https://github.com/OpenCanoeTiming/c123-live-mini/issues/339)) ([b1ecff5](https://github.com/OpenCanoeTiming/c123-live-mini/commit/b1ecff59f73a28d2f753df4af88e7a4b475af703))
* **server:** ingest v2 Attempts, deletes, Phase replace, on-course set and classification ([#314](https://github.com/OpenCanoeTiming/c123-live-mini/issues/314)) ([6413818](https://github.com/OpenCanoeTiming/c123-live-mini/commit/6413818a7bedc36b9a215dd592aa14e84737d54b))
* **server:** ingest v2 authentication and the entity resources ([#313](https://github.com/OpenCanoeTiming/c123-live-mini/issues/313)) ([933e084](https://github.com/OpenCanoeTiming/c123-live-mini/commit/933e084540e8d1087028f1f3d347a8925e0e045d))
* **server:** live store, keys, seq, provisioning and the empty route skeleton ([#307](https://github.com/OpenCanoeTiming/c123-live-mini/issues/307)) ([c379b4f](https://github.com/OpenCanoeTiming/c123-live-mini/commit/c379b4f1ed0334aff45ee3f77573325db8a0b950))
* **server:** merge function of the live tier and the vector runner ([#309](https://github.com/OpenCanoeTiming/c123-live-mini/issues/309)) ([a82fd05](https://github.com/OpenCanoeTiming/c123-live-mini/commit/a82fd05959686396a741344d31a37a92276de095))
* **server:** public reads of the live tier ([#316](https://github.com/OpenCanoeTiming/c123-live-mini/issues/316)) ([ce65c52](https://github.com/OpenCanoeTiming/c123-live-mini/commit/ce65c52cc8f20d9a18b511012cf4bf1b365d3b31))
* **server:** public stream as Server-Sent Events with a heartbeat ([#318](https://github.com/OpenCanoeTiming/c123-live-mini/issues/318)) ([70eed90](https://github.com/OpenCanoeTiming/c123-live-mini/commit/70eed9043528e090154dd473c8929688bba3d961))
* **server:** security headers through @fastify/helmet ([#122](https://github.com/OpenCanoeTiming/c123-live-mini/issues/122)) ([#330](https://github.com/OpenCanoeTiming/c123-live-mini/issues/330)) ([00ac9d0](https://github.com/OpenCanoeTiming/c123-live-mini/commit/00ac9d0ca0068b0636e3cd08c4edf324449922b9))
* **server:** standing assembly on the live tier and the ingest unit ([#310](https://github.com/OpenCanoeTiming/c123-live-mini/issues/310)) ([4d3ac2e](https://github.com/OpenCanoeTiming/c123-live-mini/commit/4d3ac2ece6a053d2d54b496eccaa96c9be43ee28))
* **server:** the event resource under the event's key; a Course's layout fields in ingest v2 ([#340](https://github.com/OpenCanoeTiming/c123-live-mini/issues/340)) ([4a9e8a2](https://github.com/OpenCanoeTiming/c123-live-mini/commit/4a9e8a275895407c361d2d2de1c933b55e165d9a))
* the event image (server and client) ([#341](https://github.com/OpenCanoeTiming/c123-live-mini/issues/341)) ([d91ee3a](https://github.com/OpenCanoeTiming/c123-live-mini/commit/d91ee3ad2735b5f1c80f8e2c9cbedd3e8a4b5974))
* the event's state, and the calendar entry that serves it ([#334](https://github.com/OpenCanoeTiming/c123-live-mini/issues/334)) ([#338](https://github.com/OpenCanoeTiming/c123-live-mini/issues/338)) ([d7e48d1](https://github.com/OpenCanoeTiming/c123-live-mini/commit/d7e48d1564a9d2510d421deb139fdae2bd5c1dce))


### Bug Fixes

* **check:** read the start cell as one time or as both runs of a linked pair ([#388](https://github.com/OpenCanoeTiming/c123-live-mini/issues/388)) ([21061ed](https://github.com/OpenCanoeTiming/c123-live-mini/commit/21061edf4567cbd287df306e2b135c14a9a703a2))
* **client:** a response the client cannot use never leaves the page stuck ([#369](https://github.com/OpenCanoeTiming/c123-live-mini/issues/369)) ([1d659cf](https://github.com/OpenCanoeTiming/c123-live-mini/commit/1d659cf7e5660023497a88b8af5aa6a23184b64c))
* **client:** keep live results visible when a favourite notification fails ([#366](https://github.com/OpenCanoeTiming/c123-live-mini/issues/366)) ([c67addc](https://github.com/OpenCanoeTiming/c123-live-mini/commit/c67addc99837403cf635e9b642452de297a4ada5)), refs [#363](https://github.com/OpenCanoeTiming/c123-live-mini/issues/363)
* **client:** smaller client faults ([#365](https://github.com/OpenCanoeTiming/c123-live-mini/issues/365)) ([#370](https://github.com/OpenCanoeTiming/c123-live-mini/issues/370)) ([f18f6ab](https://github.com/OpenCanoeTiming/c123-live-mini/commit/f18f6abb8cc2ec623dfc57f4d7dc6538b2eedd1c))
* **live:** a large frame no longer drops a healthy reader; runbook and crowd script follow-ups ([#409](https://github.com/OpenCanoeTiming/c123-live-mini/issues/409)) ([23f4d3d](https://github.com/OpenCanoeTiming/c123-live-mini/commit/23f4d3df33d67c17e76d782fedbdad5207f26123))
* **live:** page the calendar from one snapshot of the order ([#382](https://github.com/OpenCanoeTiming/c123-live-mini/issues/382)) ([9e3db42](https://github.com/OpenCanoeTiming/c123-live-mini/commit/9e3db42fd3a6f4cc6e297ef3a7adf8c1eafe8e5a))
* **server:** apply a changed birth-date publication to open public streams ([#367](https://github.com/OpenCanoeTiming/c123-live-mini/issues/367)) ([7482095](https://github.com/OpenCanoeTiming/c123-live-mini/commit/7482095a3f11da377fbcc354f005a1218840c0dc))
* **server:** derive pending for a standing entry whose second run has not started ([#415](https://github.com/OpenCanoeTiming/c123-live-mini/issues/415)) ([ca12e76](https://github.com/OpenCanoeTiming/c123-live-mini/commit/ca12e76f62c7bebf3535000c58194ae9e2dbc429))
* **server:** errors no route answers itself carry the error envelope ([#371](https://github.com/OpenCanoeTiming/c123-live-mini/issues/371)) ([e91f018](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e91f0189e2da01ea0fb44656c05ef557b44f342c))
* **server:** live age-category standings from the entries, not the class ([#325](https://github.com/OpenCanoeTiming/c123-live-mini/issues/325)) ([6a98d46](https://github.com/OpenCanoeTiming/c123-live-mini/commit/6a98d468321fc52f8e86ed6c164335d4c49cd99c))
* **server:** refuse on-course attempt ids that are not phaseId:bib ([#368](https://github.com/OpenCanoeTiming/c123-live-mini/issues/368)) ([5d74567](https://github.com/OpenCanoeTiming/c123-live-mini/commit/5d745677d602ef243af63dc009741d1a8b644ba4))
* **tooling:** check:live compares the whole Entry and the on-course order during the replay ([#354](https://github.com/OpenCanoeTiming/c123-live-mini/issues/354)) ([f6404ee](https://github.com/OpenCanoeTiming/c123-live-mini/commit/f6404ee614f8c4e853bc29fcf425930c4eac5c4a))
* **tooling:** check:race decides an empty event from its own content ([#350](https://github.com/OpenCanoeTiming/c123-live-mini/issues/350)) ([fa54c63](https://github.com/OpenCanoeTiming/c123-live-mini/commit/fa54c63db069bb43a302b0d9d1e66efcf0542e44))


### Performance Improvements

* **client:** a frame costs the page no timers, no row comparison and no redraw; design system 2.4.0 with the shared tick (part of [#404](https://github.com/OpenCanoeTiming/c123-live-mini/issues/404)) ([#410](https://github.com/OpenCanoeTiming/c123-live-mini/issues/410)) ([13d9cd2](https://github.com/OpenCanoeTiming/c123-live-mini/commit/13d9cd2f30182a6b33794dc8294474db2f94bde6))
* **client:** a frame that changes one row draws one row on the event page ([#395](https://github.com/OpenCanoeTiming/c123-live-mini/issues/395)) ([8798bab](https://github.com/OpenCanoeTiming/c123-live-mini/commit/8798babc2793bdc87e9acc7ad0d22aacc180b29e))
* **client:** a stream frame that moves a running time draws the on-course panel and selects nothing else (part of [#404](https://github.com/OpenCanoeTiming/c123-live-mini/issues/404)) ([#405](https://github.com/OpenCanoeTiming/c123-live-mini/issues/405)) ([205bfd7](https://github.com/OpenCanoeTiming/c123-live-mini/commit/205bfd7a583654460f7f9b027f65373ae697867e))
* **client:** the page does the work of a frame once for what changed (part of [#404](https://github.com/OpenCanoeTiming/c123-live-mini/issues/404)) ([#411](https://github.com/OpenCanoeTiming/c123-live-mini/issues/411)) ([650f4ef](https://github.com/OpenCanoeTiming/c123-live-mini/commit/650f4ef288492dbdab4a6fe2645b88759ef1fea8))
* **client:** the page keeps up with a fast stream in the on-course view ([#397](https://github.com/OpenCanoeTiming/c123-live-mini/issues/397)) ([96d2cac](https://github.com/OpenCanoeTiming/c123-live-mini/commit/96d2cac7defca0eadcbd5f92c7764aedcfedc0a4))


### Documentation

* compatibility of the first release on the new line ([#416](https://github.com/OpenCanoeTiming/c123-live-mini/issues/416)) ([a09f510](https://github.com/OpenCanoeTiming/c123-live-mini/commit/a09f5103b519740f8caf08fb90e3b3a6d7338aa1))
* first production deploy, admin page, environment table, removal of old plans ([#418](https://github.com/OpenCanoeTiming/c123-live-mini/issues/418)) ([af40321](https://github.com/OpenCanoeTiming/c123-live-mini/commit/af403216c7ebc65a44cb41e47213aff2a2db6fca))


### Code Refactoring

* **server:** delete the legacy ingest, API, WebSocket and store code ([#342](https://github.com/OpenCanoeTiming/c123-live-mini/issues/342)) ([3a9f68d](https://github.com/OpenCanoeTiming/c123-live-mini/commit/3a9f68df5b8ff5574b597f1e3143de2ac813b636))

## [0.13.0](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.12.4...v0.13.0) (2026-08-01)


### Features

* **client:** upgrade to React 19 and rvp-design-system 1.2.0 ([#217](https://github.com/OpenCanoeTiming/c123-live-mini/issues/217)) ([757f680](https://github.com/OpenCanoeTiming/c123-live-mini/commit/757f6806df8d591464b73dd952a44093b9c70e4b))

## [0.12.4](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.12.3...v0.12.4) (2026-05-13)


### Bug Fixes

* hoist jsdom to root devDependencies for vitest workspace resolution ([ce0eb90](https://github.com/OpenCanoeTiming/c123-live-mini/commit/ce0eb9007e1e588fd8e6a40ffeeb3e027e3405d3))

## [0.12.3](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.12.2...v0.12.3) (2026-04-29)


### Bug Fixes

* **server:** prune stale records on XML re-ingest ([#189](https://github.com/OpenCanoeTiming/c123-live-mini/issues/189)) ([2a2d08d](https://github.com/OpenCanoeTiming/c123-live-mini/commit/2a2d08d754bff34095a0bbf72509ca3e4733e39e)), closes [#156](https://github.com/OpenCanoeTiming/c123-live-mini/issues/156)

## [0.12.2](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.12.1...v0.12.2) (2026-04-29)


### Bug Fixes

* **client:** refetch run detail after WS_FULL/WS_REFRESH ([#182](https://github.com/OpenCanoeTiming/c123-live-mini/issues/182)) ([cfd6a0d](https://github.com/OpenCanoeTiming/c123-live-mini/commit/cfd6a0d634c6d8068157e9e69b2fd8b5a46902f2))

## [0.12.1](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.12.0...v0.12.1) (2026-04-29)


### Bug Fixes

* **server:** sanitise C123 TCP best-run pollution in BR2 results ([#181](https://github.com/OpenCanoeTiming/c123-live-mini/issues/181)) ([d5630da](https://github.com/OpenCanoeTiming/c123-live-mini/commit/d5630da3e58b17b2ef05fb105085bfdd32c7c1b9))

## [0.12.0](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.11.0...v0.12.0) (2026-04-22)


### Features

* **client:** priority visual improvements of live results ([#159](https://github.com/OpenCanoeTiming/c123-live-mini/issues/159)) ([#178](https://github.com/OpenCanoeTiming/c123-live-mini/issues/178)) ([e8fe5e6](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e8fe5e659ef1ee44d98ff622f42619d4d5c79d26))

## [0.11.0](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.10.1...v0.11.0) (2026-04-22)


### Features

* **client:** add favorites filter toggle to startlist view ([#176](https://github.com/OpenCanoeTiming/c123-live-mini/issues/176)) ([cf533ef](https://github.com/OpenCanoeTiming/c123-live-mini/commit/cf533efe0641dd1ed7a37415ffbc293270c162ee)), closes [#152](https://github.com/OpenCanoeTiming/c123-live-mini/issues/152)

## [0.10.1](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.10.0...v0.10.1) (2026-04-22)


### Bug Fixes

* **client:** trigger class tabs standalone row at 4+ categories ([#174](https://github.com/OpenCanoeTiming/c123-live-mini/issues/174)) ([e027140](https://github.com/OpenCanoeTiming/c123-live-mini/commit/e027140591745c24362cee90df5060c5f05ad097)), closes [#153](https://github.com/OpenCanoeTiming/c123-live-mini/issues/153)

## [0.10.0](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.9.1...v0.10.0) (2026-04-22)


### Features

* **client:** auto-select current day on event open ([#166](https://github.com/OpenCanoeTiming/c123-live-mini/issues/166)) ([77c8883](https://github.com/OpenCanoeTiming/c123-live-mini/commit/77c88832b576f7425a83919af8079a810908d181)), closes [#161](https://github.com/OpenCanoeTiming/c123-live-mini/issues/161)


### Bug Fixes

* **client:** clear text filter on class/category switch ([#167](https://github.com/OpenCanoeTiming/c123-live-mini/issues/167)) ([77203e9](https://github.com/OpenCanoeTiming/c123-live-mini/commit/77203e9af98d33d8c4dbe2d411b7edba7bff0408)), closes [#149](https://github.com/OpenCanoeTiming/c123-live-mini/issues/149)
* **client:** force class tabs to own row below desktop breakpoint ([#169](https://github.com/OpenCanoeTiming/c123-live-mini/issues/169)) ([a679f46](https://github.com/OpenCanoeTiming/c123-live-mini/commit/a679f464f0fe3e8fc0641e626ecb3557d30b3079)), closes [#153](https://github.com/OpenCanoeTiming/c123-live-mini/issues/153)
* **client:** prevent iOS Safari zoom on SearchInput focus ([#168](https://github.com/OpenCanoeTiming/c123-live-mini/issues/168)) ([9ef3d5f](https://github.com/OpenCanoeTiming/c123-live-mini/commit/9ef3d5fd0a595d5edfb0e3a49b4cfd2e70cb9ba4)), closes [#160](https://github.com/OpenCanoeTiming/c123-live-mini/issues/160)
* route BR result to correct run column when only one run exists ([#170](https://github.com/OpenCanoeTiming/c123-live-mini/issues/170)) ([ec2cc2a](https://github.com/OpenCanoeTiming/c123-live-mini/commit/ec2cc2a77feae794f69bb3b0a3a589f52d76e029)), closes [#155](https://github.com/OpenCanoeTiming/c123-live-mini/issues/155)
* **server:** surface per-run DNF/DNS status in BR combined results ([#171](https://github.com/OpenCanoeTiming/c123-live-mini/issues/171)) ([aff6ad3](https://github.com/OpenCanoeTiming/c123-live-mini/commit/aff6ad3d67ada029a6e8ff41ba2ee739911ce2dd))

## [0.9.1](https://github.com/OpenCanoeTiming/c123-live-mini/compare/v0.9.0...v0.9.1) (2026-04-22)


### Bug Fixes

* **server:** retag [#150](https://github.com/OpenCanoeTiming/c123-live-mini/issues/150)/[#157](https://github.com/OpenCanoeTiming/c123-live-mini/issues/157) fix chain so Release Please proposes a release ([#164](https://github.com/OpenCanoeTiming/c123-live-mini/issues/164)) ([6e60ae4](https://github.com/OpenCanoeTiming/c123-live-mini/commit/6e60ae4ad2f5db81dbc3ac52a6f72dc672d63f73))
