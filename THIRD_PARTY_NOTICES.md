# 第三方依赖说明

SPACEEYES 原创源码按根目录 LICENSE 的 MIT 许可发布。第三方依赖及 NASA 数据、纹理不因被本项目使用而改为 MIT；具体版本以 Cargo.lock 和 package-lock.json 为准。

## 本轮新增的时间依赖

Hifitime 4.3.1 用于 Rust 核心的 UTC/TDB 转换，包元数据声明为 MPL-2.0。本项目未修改其源码。它不是 Nyx 任务传播器；Nyx 仍只属于后续服务器计算模块。

- 固定版本源码：https://crates.io/api/v1/crates/hifitime/4.3.1/download
- 上游项目：https://github.com/nyx-space/hifitime
- 随网页提供的原始许可证：[MPL-2.0](web/public/licenses/hifitime-MPL-2.0.txt)，运行时路径 `/licenses/hifitime-MPL-2.0.txt`。

分发说明应保留其单独许可和上述对应源码获取方式，不能把 Hifitime 文件标为项目原创 MIT 源码。本页记录本轮新增依赖及许可事实，不声称已经完成所有传递依赖的许可审计。

Bevy 0.19.1 的包元数据为 MIT OR Apache-2.0；默认字体和其他依赖保留各自上游权利。NASA 资产的来源与散列记录在 validation 下的固定资源清单中。

## Fira Mono 标签字体

字体沿用 Bevy 0.19.1 发布包中的 `bevy_text/src/FiraMono-subset.ttf`，原样外置到网页 `/assets/fonts/FiraMono-subset.ttf`，未修改字体字节。来源 https://crates.io/api/v1/crates/bevy_text/0.19.1/download 。字体按 SIL Open Font License 1.1 单独分发，版权为 Mozilla Foundation 和 Telefonica S.A.；完整原文见 [Fira-OFL-1.1.txt](web/public/licenses/Fira-OFL-1.1.txt)，上游 https://github.com/mozilla/Fira/blob/master/LICENSE 。

## Constellations and stellar photometry

- Sky figures and label anchors adapted from [D3-Celestial](https://github.com/ofrohn/d3-celestial/tree/master/data), copyright 2015 Olaf Frohn, [BSD 3-Clause](web/public/licenses/d3-celestial.txt). These are conventional stick figures, not formal IAU boundaries.
- Mean G magnitudes from [Gaia DR3](https://doi.org/10.1051/0004-6361/202243940), Gaia Collaboration et al. (2023). This work has made use of data from the European Space Agency (ESA) mission [Gaia](https://www.cosmos.esa.int/gaia), processed by the [Gaia Data Processing and Analysis Consortium (DPAC)](https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement.
- The offline matching procedure in [prepare-sky-guide.py](tools/prepare-sky-guide.py) associates NASA Eyes directions with Gaia positions propagated from 2016 to 2000 where proper motions are available. It rejects separations of 3 arcsec or more, alternatives within 6 arcsec in the G < 9.5 sample, duplicate candidates and magnitude differences of 1.6 or more. These are estimated associations. The display uses millimagnitudes, null denotes original NASA Eyes photometry.
