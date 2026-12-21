---
name: spaceeyes
description: Use the SpaceEyes MCP server from any repository to search the SpaceEyes solar system catalog, identify spacecraft and moons, convert Unix UTC and J2000 TDB seconds, or create shareable SpaceEyes 3D scene URLs. 适用于太空之眼天体检索、时间转换和场景链接。
---

# SpaceEyes

Use the configured `spaceeyes` stdio MCP server. If missing, follow the [installation guide](https://github.com/spacelibres/spaceeyes/blob/main/mcp/README.md). Never substitute unrelated SSH tools or fabricate results.

1. Discover tools and call `spaceeyes_info` with `{}`. Use the returned version and capabilities. Read structuredContent or its JSON text equivalent. Check protocol errors and isError first.
2. Resolve the target with `spaceeyes_search` using e.g. `{"query":"ISS"}`, `{"query":"地球"}` or `{"query":"sc_noaa_21"}`. Search matches catalog names and IDs. If needed try the English name or identifier. Pass next_offset as offset with the same query until null. Use the exact returned ID. Ask for clarification if multiple plausible targets remain. Never offer unsupported entries as working scenes.
3. For an explicit instant, resolve the timezone first. Call `spaceeyes_time` with `{"from":"unix_utc","seconds":946728000}` and use j2000_tdb. For the inverse use `{"from":"j2000_tdb","seconds":0}`. Both use seconds. Unix cannot uniquely represent leap seconds.
4. Generate a link with `spaceeyes_scene` using e.g. `{"target_id":"sc_iss","mode":"nearby"}`. Use system for the surrounding system. Include tdb only for an explicit instant, which pauses playback. Return the exact URL and describe the target and time. Only open the link when requested.

Catalog coverage is a build snapshot. Never infer a live position, mission availability at an epoch or a successful browser operation from a generated link. Report missing capabilities explicitly.
