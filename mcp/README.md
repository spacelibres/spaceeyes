# SpaceEyes MCP

独立 Rust 服务，使用 [官方 Rust SDK](https://github.com/modelcontextprotocol/rust-sdk) 的 stdio 传输。运行时只需本机可执行文件，不监听端口、不读取其他仓库文件、不访问 NASA。打开生成的链接后，网页才会按需加载数据。

## 在其他仓库使用

在可信的 SpaceEyes 仓库根目录使用 Rust 1.96.0 和 Node 24.15.0 构建。Node 只用于构建时从现有平台导出目录，更新目录后须重新构建。保留 Cargo.lock，构建目标平台对应的二进制。

```sh
cargo +1.96.0 build --locked --release --manifest-path mcp/Cargo.toml
```

在 Codex 配置中注册以下条目，将 command 换成本机绝对路径。Windows 使用 `spaceeyes-mcp.exe` 和正斜杠。其他支持 stdio 的客户端同样使用该命令，无需参数或密钥。

```toml
[mcp_servers.spaceeyes]
command = "/absolute/path/to/spaceeyes/mcp/target/release/spaceeyes-mcp"
```

复制 [spaceeyes 技能目录](../.agents/skills/spaceeyes) 到调用仓库的 `.agents/skills/spaceeyes`，或个人 `~/.codex/skills/spaceeyes`。重新加载客户端后可输入「$spaceeyes 查找 ISS，生成地球周边的空间站近景链接」。仅复制技能不会安装服务。

## 直接调用

客户端先完成 initialize 和 notifications/initialized，然后用 tools/list 查看参数模式。下面是单个 tools/call 请求。成功结果读取 result.structuredContent，兼容客户端也可解析 result.content 的 JSON 文本。先检查 error 和 result.isError。

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"spaceeyes_scene","arguments":{"target_id":"earth","mode":"system","tdb":0}}}
```

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| spaceeyes_info | {} | 服务版本、目录数量、能力与数据边界 |
| spaceeyes_search | 可选 query、offset | 按名称或 ID 搜索，每页至多 25 条，返回 items、total、next_offset |
| spaceeyes_time | from 为 unix_utc 或 j2000_tdb，seconds 为秒数 | unix_utc 与 j2000_tdb，闰秒沿用核心折叠规则 |
| spaceeyes_scene | 已支持的 target_id，可选 mode 为 nearby 或 system，可选 tdb 秒数 | 官方站点 URL，指定时间即暂停，不控制现有浏览器 |

静态目录无法确认指定时间的轨道覆盖。未知目标或非法参数返回错误。未提供远程 HTTP、实时星历或写入控制。

## 验证

从仓库根目录执行以下命令。[独立客户端示例](smoke.test.mjs) 使用临时工作目录启动服务，通过标准流完成握手、分页、时间往返、场景解析和错误检查。

```sh
cargo +1.96.0 build --locked --manifest-path mcp/Cargo.toml
node --test mcp/smoke.test.mjs
```

新增接口时同步更新工具描述、Skill、示例和测试。修改 core 版本时同步更新 mcp/Cargo.lock 中的路径依赖。
