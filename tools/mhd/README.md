# 三维单流体理想 MHD 实验

在仓库外的空输出目录运行 rustc --edition 2024 -O /path/to/tools/mhd/main.rs -o solve，然后分别执行 ./solve earth 和 ./solve mars。用同样命令加 --test 构建单元测试。生成文件对应 web/public 下同名文件，替换时同步 web/lib/mhd.ts 的 SHA256。仅供内部实验回放，压力恢复会改变能量，尚未通过网格收敛与独立轨道验证，不向 MCP 或公共 SDK 提供科学预测接口。

- 地球采用 NOAA [质子](https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json) 和 [磁场](https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json) 的 SOLAR1 同刻有效记录。滚动源摘录 solar1.csv 依次为 Unix 秒、质子数密度 cm⁻³、温度 K、GSE 速度 xyz km/s、GSE 磁场 xyz nT。2026-12-21 06:57–08:27 UTC 每分钟左端保持，末行是终点。未校正 L1 传播时间。固定 5 RE 内边界，初始密度与温度沿用首行，轴向偶极取 IGRF14.COF 2025 g10，忽略倾角。RE 为 6371.2 km，格距 1.5 RE，预热 1800 秒，每 120 秒一帧。
- 火星取 [MAVEN / Mars Express 论文表 1 Run 1](https://lasp.colorado.edu/maven/files/2018/02/Oxygen-Ion-Energization-at-Mars_Comparison-of-MAVEN-and-Mars-Express-Observations-to-Global-Hybrid-Simulation.pdf#page=32) 的观测约束参数，MSO 恒定质子来流。3390 km 阶梯反射球，格距 0.25 个火星半径，预热 100 秒，每 4 秒一帧。未复现论文的混合模型，未含重离子、电离层及地壳磁场。
- 32³ 笛卡尔有限体积，正 X 来流边界，其余外面零梯度。Rusanov 通量，GLM 散度清理，地球扣除静态偶极背景通量。末帧在非边界流体区的 h RMS(div B)/RMS(B) 地球 0.06155，火星 0.02705。非正压绝热恢复次数分别为 3694524/433520640、0/12353536，分母含内部固定格。仅定性展示。
- 按 xyz 中 x 最快存偶数下标网格，每帧 16³ 个六元小端 f32，速度 km/s 后接磁场 nT，内边界内置零。31 帧线性插值，末尾重置，不跨尾首插值。按当前日向和近似 J2000 轨道法向定向，时间轴只控制经过秒数。青线每 450 km/s 对应一个格距，近内边界截短。地球 x < −5 RE 区域画相对首帧的 ΔBz，0.3 RE/nT，截到一个格距。无单粒子轨迹或磁重联判定。
