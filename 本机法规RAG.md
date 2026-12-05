# 在本机使用法规库

从网站首页打开关税小助手，输入“只换个包装再卖到内地，能免关税吗？”，再追问“第几页？”。答案下面的出处可以打开对应的 PDF 原页。想限定资料范围时，在问题前加上“本机法规库：”。

## 数据在哪里

本版使用原先归档到本机 PostgreSQL 的 PDF、逐页文字和文件指纹。文档目录、原文和页码来自同一批导入回执。检索索引位于 `%LOCALAPPDATA%\HainanTrade\policy-rag-v1\index.sqlite3`，旁边的 `index.bge.npz` 是正文向量。PDF 原件仍由本机 PostgreSQL 提供。中文模型保存在索引旁的模型目录，磁盘上的原始资料目录也继续保留。

法规正文按条款拆分，税则附件按表格行保留税号、列名和限定语。口语问法使用中文向量和全文索引检索，文号和税号优先精确匹配。两页复杂表单按原页查阅。小助手默认用 DSH 的本机工具摘取原文，回答可定位到文件和页码。归档日期之后的政策变化需要另查官方公告。

## 运行

在这个工作目录运行以下命令。启动本机预览需要本机资料库处于运行状态，以及此项目既有的 DSH 运行环境。当前网站与数据已经准备好，平时仅需执行最后一行。

```powershell
python -X utf8 ops/build-policy-rag.py --receipt ab6224d505c55c26f87a782b488ea9655afd13b8e857a12561a134cb6f246623
python -X utf8 policy_rag_vectors.py --prepare --build
python -X utf8 ops/start-policy-rag-local.py --port 8879
```

打开 [本机验收站](http://127.0.0.1:8879/)。重建时需要支持 FTS5 的 SQLite、项目的 PostgreSQL 驱动、PyMuPDF、NumPy、ONNX Runtime 和 tokenizers。首次准备模型时会下载并核验固定版本的模型文件。已有模型时可直接运行 `python -X utf8 policy_rag_vectors.py --build`，按索引版本重建或复用向量。

默认的法规命中通过本机摘录回答。需要试验在线模型解读时，启动预览可显式加 `--public-excerpts`。这会允许已配置的模型收到用户的问题和已关联官方来源的归档短摘录。该开关只影响本机法规解读，普通网站咨询沿用网站原有流程。

## 验收

`python -X utf8 -m unittest discover -q` 可运行现有测试。抽查时分别用口语问题、完整文号、具体税号和一个无关问题，核对答案链接的原始 PDF、页码及限定条件。本机完整资料含 150 份，原始 PDF 保存在本机 PostgreSQL，供公开服务使用的 84 份另有独立回执。发布包只含评审允许公开的正文、PDF 和检索模型。

## 与演示站使用相同的数据

供演示的本机入口为 http://127.0.0.1:18930/ ，云端入口为 https://indusmind.ai/hainan-trade/ 。两个入口的 `api/policies/library` 应返回相同的 receipt、files、pages 和 chunks。逐字节检查用 `ops/sync-published-rag.py`，结构化贸易数据库用 `ops/sync-business-live.py`。两个演示入口都独立保存各自用户的草稿和登录状态。

运行本机公开版时，设置 `HAINAN_RAG_PUBLISHED=1` 和 `HAINAN_POLICY_RAG_INDEX`（指向公共版本目录内的 index.sqlite3），再以端口 18930 运行启动命令。公共数据目录默认保存在 `%LOCALAPPDATA%/HainanTrade/policy-rag-public`。完整评审清单由维护方本机保存。使用 `python ops/build-published-rag.py <清单> <新的发布目录>` 构建公开数据库、向量、固定模型和校验回执，导入前请先审阅来源与使用范围。
