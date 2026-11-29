/* Model atlas — Client half. The curated model catalog is embedded below. */
const SNAPSHOT = {"updated":"2026-11","models":[{"id":"qwen3.7-plus","name":"Qwen3.7-Plus","company":"阿里巴巴（Alibaba Cloud / Qwen）","series":"Qwen3.7","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源多模态模型（细节未公开）","context":"1M","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-05","positioning":"性能、速度与成本均衡的 Plus 档主力模型","benchmarks":[],"tags":["Plus","均衡","视觉理解"],"source":"https://www.alibabacloud.com/help/en/model-studio/models","apiProvider":"阿里云百炼（Model Studio / DashScope）","apiSource":"https://www.alibabacloud.com/help/en/model-studio/models","page":"cloud"},{"id":"qwen3.8-flash","name":"Qwen3.8-Flash","company":"阿里巴巴（Alibaba Cloud / Qwen）","series":"Qwen3.8","tier":"小模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源多模态模型（细节未公开）","context":"1M","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-09","positioning":"兼顾速度与成本的百万上下文 Flash 型号","benchmarks":[],"tags":["Flash","1M上下文","低成本"],"source":"https://www.alibabacloud.com/help/en/model-studio/models","apiProvider":"阿里云百炼（Model Studio / DashScope）","apiSource":"https://www.alibabacloud.com/help/en/model-studio/models","page":"cloud"},{"id":"qwen4-max","name":"Qwen4-Max","company":"阿里巴巴（Alibaba Cloud / Qwen）","series":"Qwen4","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源多模态模型（细节未公开）","context":"1M（思考模式最大输出 262K）","modality":"文本、图像、视频输入 → 文本","license":"闭源","released":"2026-11","positioning":"新一代旗舰多模态模型，适合编程、办公与复杂 Agent 任务","benchmarks":[],"tags":["旗舰","多模态","Agent","1M上下文"],"source":"https://www.alibabacloud.com/help/en/model-studio/qwen4-max","apiProvider":"阿里云百炼（Model Studio / DashScope）","apiSource":"https://www.alibabacloud.com/help/en/model-studio/models","page":"cloud"},{"id":"ernie-5.1","name":"ERNIE 5.1（文心 5.1）","company":"百度（Baidu）","series":"文心 ERNIE 5","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研 MoE（细节未公开）","context":"128K（最大输出 64K）","modality":"文本输入 → 文本","license":"闭源","released":"2026","positioning":"百度千帆平台当前在架的文心旗舰文本模型","benchmarks":[],"tags":["旗舰","文本生成","Agent"],"source":"https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j","apiProvider":"百度千帆（Qianfan）","apiSource":"https://cloud.baidu.com/doc/qianfan/s/Jm8r1826a","page":"cloud"},{"id":"gemini-4-argon","name":"Gemini 4 Argon","company":"谷歌（Google DeepMind）","series":"Gemini 4 Argon","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M 统一输入输出（长解码最高 1M）","modality":"文本、图像、音频、视频、PDF 输入 → 文本","license":"闭源","released":"2026-09","positioning":"Gemini 4 首批元素命名模型之一（氩），面向复杂软件工程、深度推理、企业知识工作与网络安全","benchmarks":[],"tags":["Gemini 4","元素命名","前沿推理","多模态","1M上下文"],"source":"https://aistudio.google.com/docs/latest-model","apiProvider":"Gemini API","apiSource":"https://aistudio.google.com/docs/latest-model","page":"cloud"},{"id":"gemini-4-carbon","name":"Gemini 4 Carbon","company":"谷歌（Google DeepMind）","series":"Gemini 4 Carbon","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M 统一输入输出（长解码最高 1M）","modality":"文本、图像、音频、视频、PDF 输入 → 文本","license":"闭源","released":"2026-10","positioning":"Gemini 4 前沿推理旗舰（碳），面向长程 Agent、复杂代码、数学与科学任务","benchmarks":[],"tags":["Gemini 4","元素命名","旗舰推理","Agent","1M上下文"],"source":"https://aistudio.google.com/docs/latest-model","apiProvider":"Gemini API","apiSource":"https://aistudio.google.com/docs/latest-model","page":"cloud"},{"id":"gemini-4-hydrogen","name":"Gemini 4 Hydrogen","company":"谷歌（Google DeepMind）","series":"Gemini 4 Hydrogen","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M 统一输入输出（长解码最高 1M）","modality":"文本、图像、音频、视频、PDF 输入 → 文本","license":"闭源","released":"2026-11","positioning":"Gemini 4 高频执行模型（氢），替代 Flash 档，主打日常编程、Agent 工作流与速度","benchmarks":[],"tags":["Gemini 4","元素命名","高速","Agent","多模态"],"source":"https://blog.google/intl/en-in/products/introducing-gemini-4-hydrogen/","apiProvider":"Gemini API","apiSource":"https://aistudio.google.com/docs/latest-model","page":"cloud"},{"id":"gemini-4-neon","name":"Gemini 4 Neon","company":"谷歌（Google DeepMind）","series":"Gemini 4 Neon","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M 统一输入输出（长解码最高 1M）","modality":"文本、图像、音频、视频、PDF 输入 → 文本","license":"闭源","released":"2026-11","positioning":"Gemini 4 最新元素模型（氖），面向长时代理工作流，可在 Antigravity 中编排 Hydrogen 子代理","benchmarks":[],"tags":["Gemini 4","元素命名","长程 Agent","高速推理","多模态"],"source":"https://aistudio.google.com/docs/latest-model","apiProvider":"Gemini API","apiSource":"https://aistudio.google.com/docs/latest-model","page":"cloud"},{"id":"deepseek-v4-pro","name":"DeepSeek-V4-Pro-0813","company":"深度求索（DeepSeek）","series":"DeepSeek V4","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研 MoE（细节未公开）","context":"1M（最大输出 384K）","modality":"文本输入 → 文本","license":"闭源","released":"2026-08","positioning":"V4 系列 Pro 档，面向复杂 Agent 与深度推理的高能力模型","benchmarks":[],"tags":["Pro","深度思考","Agent","1M上下文"],"source":"https://api-docs.deepseek.com/quick_start/pricing","apiProvider":"DeepSeek API","apiSource":"https://api-docs.deepseek.com/quick_start/pricing","page":"cloud"},{"id":"deepseek-v4.1-flash","name":"DeepSeek-V4.1-Flash-1017","company":"深度求索（DeepSeek）","series":"DeepSeek V4","tier":"小模型","params":"552B 总参数（MoE），输入激活 8B、输出激活 16B","paramsB":552,"activeB":16,"architecture":"Causal Encoder–Decoder 非对称 MoE，原生视觉","context":"1M（最大输出 384K）","modality":"文本、图像输入 → 文本","license":"开放权重（DeepSeek 官方开源）","released":"2026-10","positioning":"面向 Agent 与编程的高性价比原生多模态闪电模型","benchmarks":[],"tags":["MoE","原生视觉","Agent","编程","1M上下文"],"source":"https://api-docs.deepseek.com/quick_start/pricing","apiProvider":"DeepSeek API","apiSource":"https://api-docs.deepseek.com/quick_start/pricing","page":"local"},{"id":"hy4","name":"Hy4","company":"腾讯（Tencent）","series":"Hy4","tier":"大模型","params":"770B 总参数（MoE，49B 激活）","paramsB":770,"activeB":49,"architecture":"MoE","context":"1M（最大输入约 960K，输出 64K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-11","positioning":"面向长程软件工程等复杂任务的高能力旗舰","benchmarks":[],"tags":["旗舰","MoE","编程","1M上下文"],"source":"https://cloud.tencent.com.cn/document/product/1823/130051","apiProvider":"腾讯云 TokenHub","apiSource":"https://cloud.tencent.com.cn/document/product/1823/130051","page":"cloud"},{"id":"hy4-flash","name":"Hy4 Flash","company":"腾讯（Tencent）","series":"Hy4","tier":"小模型","params":"224B 总参数（含 64B Engram，12B 激活）","paramsB":224,"activeB":12,"architecture":"MoE + Engram，原生多模态","context":"1M（最大输入 960K，输出 64K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-11","positioning":"面向日常高频任务的低成本高速模型","benchmarks":[],"tags":["Flash","MoE","低成本","1M上下文"],"source":"https://cloud.tencent.com.cn/document/product/1823/130051","apiProvider":"腾讯云 TokenHub","apiSource":"https://cloud.tencent.com.cn/document/product/1823/130051","page":"cloud"},{"id":"minimax-m3","name":"MiniMax-M3","company":"稀宇科技（MiniMax）","series":"MiniMax M","tier":"大模型","params":"428B 总参数（MoE）","paramsB":428,"activeB":null,"architecture":"稀疏 MoE，原生多模态","context":"1M","modality":"文本、图像、视频输入 → 文本","license":"开放权重","released":"2026-06","positioning":"原生多模态的 Frontier Coding 模型","benchmarks":[],"tags":["开源","MoE","编程","1M上下文"],"source":"https://platform.minimaxi.com/docs/faq/models","apiProvider":"MiniMax 开放平台","apiSource":"https://platform.minimaxi.com/docs/faq/models","page":"local"},{"id":"minimax-m3.1-flash","name":"MiniMax-M3.1-Flash","company":"稀宇科技（MiniMax）","series":"MiniMax M","tier":"小模型","params":"428B 总参数（MoE，约 23B 激活）","paramsB":428,"activeB":23,"architecture":"稀疏 MoE，原生多模态","context":"1M","modality":"文本、图像、视频输入 → 文本","license":"开放权重","released":"2026-10","positioning":"更快更省的 Agent 主力模型，思考深度可调","benchmarks":[],"tags":["Flash","MoE","Agent","高性价比"],"source":"https://platform.minimaxi.com/docs/faq/models","apiProvider":"MiniMax 开放平台","apiSource":"https://platform.minimaxi.com/docs/faq/models","page":"local"},{"id":"mimo-v2.6-flash","name":"MiMo-V2.6-Flash","company":"小米（Xiaomi）","series":"MiMo V2.6","tier":"小模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研全模态深度思考模型","context":"1M（最大输出 128K）","modality":"文本、图像、音频、视频输入 → 文本","license":"闭源","released":"2026-10","positioning":"面向专业办公高频调用与规模化任务的快速型号","benchmarks":[],"tags":["Flash","全模态","高吞吐","1M上下文"],"source":"https://mimo.mi.com/docs/zh-CN/quick-start/summary/model","apiProvider":"Xiaomi MiMo API 开放平台","apiSource":"https://mimo.mi.com/docs/zh-CN/quick-start/summary/model","page":"cloud"},{"id":"mimo-v2.6-pro","name":"MiMo-V2.6-Pro","company":"小米（Xiaomi）","series":"MiMo V2.6","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研全模态深度思考模型","context":"1M（最大输出 128K）","modality":"文本、图像、音频、视频输入 → 文本","license":"闭源","released":"2026-10","positioning":"复杂项目、长程任务与科研网络安全场景的 Pro 型号","benchmarks":[],"tags":["旗舰","全模态","深度思考","1M上下文"],"source":"https://mimo.mi.com/docs/zh-CN/quick-start/summary/model","apiProvider":"Xiaomi MiMo API 开放平台","apiSource":"https://mimo.mi.com/docs/zh-CN/quick-start/summary/model","page":"cloud"},{"id":"nova-2-lite","name":"Amazon Nova 2 Lite","company":"亚马逊（Amazon Web Services）","series":"Amazon Nova 2","tier":"小模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研多模态基础模型","context":"1M（最大输出 64K）","modality":"文本、图像、视频、文档输入 → 文本","license":"闭源","released":"2026","positioning":"高吞吐低成本的多模态推理模型，支持扩展思考与三档强度控制","benchmarks":[],"tags":["多模态","低成本","高吞吐","1M上下文"],"source":"https://docs.aws.amazon.com/nova/latest/nova2-userguide/what-is-nova-2.md","apiProvider":"Amazon Bedrock（Nova API）","apiSource":"https://aws.amazon.com/nova/models/","page":"cloud"},{"id":"nemotron-3-ultra-550b-a55b","name":"Nemotron 3 Ultra 550B","company":"英伟达（NVIDIA）","series":"Nemotron 3","tier":"大模型","params":"550B 总参数（MoE，55B 激活）","paramsB":550,"activeB":55,"architecture":"稀疏 MoE","context":"1M","modality":"文本输入 → 文本","license":"开放权重（NVIDIA Nemotron Open Model License）","released":"2026","positioning":"面向复杂推理与长上下文任务的开放权重大 MoE，可经 NIM API 调用","benchmarks":[{"name":"GPQA (no tools)","score":"87.0"},{"name":"RULER 1M","score":"94.7"}],"tags":["开源","MoE","推理","1M上下文"],"source":"https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b","apiProvider":"NVIDIA NIM API","apiSource":"https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b","page":"local"},{"id":"nemotron-3.5-lightning-30b-a3b","name":"Nemotron 3.5 Lightning 30B A3B","company":"英伟达（NVIDIA）","series":"Nemotron 3.5 Lightning","tier":"小模型","params":"30B 总参数（MoE，3B 激活）","paramsB":30,"activeB":3,"architecture":"稀疏 MoE","context":"1M","modality":"文本输入 → 文本","license":"开放权重（NVIDIA Nemotron Open Model License）","released":"2026-08","positioning":"NVIDIA 当前 30B 档主力，取代已弃用的 Nemotron 3 Nano，面向低成本推理与工具调用","benchmarks":[],"tags":["开源","MoE","小模型","1M上下文"],"source":"https://research.nvidia.com/labs/nemotron/Nemotron-3.5-Super-and-Lightning/","apiProvider":"NVIDIA NIM API","apiSource":"https://build.nvidia.com/nvidia","page":"local"},{"id":"kimi-k3.1-pro","name":"Kimi K3.1 Pro","company":"月之暗面（Moonshot AI）","series":"Kimi K3.1","tier":"大模型","params":"约 3 万亿参数（MoE）","paramsB":3000,"activeB":null,"architecture":"MoE，原生视觉，深度推理","context":"1M","modality":"文本、图像输入 → 文本","license":"开放权重（官方开源）","released":"2026-10","positioning":"Kimi 迄今最强旗舰，长程编程、3D 创作与金融研究能力显著提升","benchmarks":[{"name":"Terminal-Bench 4.0","score":"65.7"},{"name":"Kimi Code Bench 3.0 Long-horizon","score":"61.2"}],"tags":["旗舰","开源","Agent","1M上下文"],"source":"https://platform.kimi.com/docs/guide/kimi-k3-1-pro-quickstart","apiProvider":"Kimi 开放平台（Moonshot API）","apiSource":"https://platform.moonshot.ai/","page":"cloud"},{"id":"glm-5.3","name":"GLM-5.3","company":"智谱（Z.ai / Zhipu AI）","series":"GLM-5","tier":"大模型","params":"744B 总参数（MoE，约 40B 激活）","paramsB":744,"activeB":40,"architecture":"MoE，始终开启思考","context":"1M（最大输出 128K）","modality":"文本输入 → 文本","license":"开放权重（GLM 开源许可）","released":"2026-08","positioning":"面向复杂软件工程、防御性网络安全与长程任务的旗舰模型","benchmarks":[{"name":"Terminal-Bench 3.0","score":"28.3"},{"name":"DeepSWE v1.1","score":"66.9"}],"tags":["旗舰","开源","编程","Agent"],"source":"https://docs.bigmodel.cn/cn/guide/models/text/glm-5.3","apiProvider":"BigModel 开放平台（Z.ai API）","apiSource":"https://bigmodel.cn/pricing","page":"cloud"},{"id":"glm-5.3-flash","name":"GLM-5.3-Flash","company":"智谱（Z.ai / Zhipu AI）","series":"GLM-5","tier":"小模型","params":"320B 总参数（MoE，18B 激活）","paramsB":320,"activeB":18,"architecture":"MoE，原生多模态","context":"1M","modality":"文本、图像、视频输入 → 文本","license":"开放权重（GLM 开源许可）","released":"2026-08","positioning":"GLM-5 系列首个原生多模态高性价比 Flash 型号","benchmarks":[],"tags":["Flash","开源","多模态","高性价比"],"source":"https://bigmodel.cn/pricing","apiProvider":"BigModel 开放平台（Z.ai API）","apiSource":"https://bigmodel.cn/pricing","page":"local"},{"id":"glm-5.3-flashx","name":"GLM-5.3-FlashX","company":"智谱（Z.ai / Zhipu AI）","series":"GLM-5.3 FlashX","tier":"小模型","params":"未公开（高速多模态档）","paramsB":0,"activeB":null,"architecture":"MoE，原生多模态","context":"1M（最大输出 128K）","modality":"文本、图像、视频输入 → 文本","license":"开放权重（GLM 开源许可）","released":"2026-11","positioning":"GLM-5.3-Flash 的高速版，最高 200 tokens/s，面向长上下文多模态 Agent 工作流","benchmarks":[],"tags":["FlashX","开源","多模态","高速"],"source":"https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash","apiProvider":"BigModel 开放平台（Z.ai API）","apiSource":"https://bigmodel.cn/pricing","page":"local"},{"id":"doubao-seed-evolving","name":"Doubao Seed-Evolving","company":"字节跳动（ByteDance / Volcengine）","series":"Doubao Seed","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研 Seed 深度思考模型","context":"1M","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-06","positioning":"面向 Agent 与编程的统一模型 ID，自动获取最新版本能力","benchmarks":[],"tags":["Agent","编程","深度思考","1M上下文"],"source":"https://docs.volcengine.com/docs/ark/latest-model?lang=zh","apiProvider":"火山方舟（Volcengine Ark）","apiSource":"https://docs.volcengine.com/docs/82379/1159178?lang=en","page":"cloud"},{"id":"claude-fable-5-2","name":"Claude Fable 5.2","company":"Anthropic","series":"Claude Fable","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-11","positioning":"面向高强度推理与长周期 Agent 任务的顶级模型","benchmarks":[],"tags":["旗舰","长程Agent","深度推理"],"source":"https://platform.claude.com/docs/en/models/overview","apiProvider":"Anthropic API","apiSource":"https://platform.claude.com/docs/en/models/overview","page":"cloud"},{"id":"claude-haiku-5-5","name":"Claude Haiku 5.5","company":"Anthropic","series":"Claude Haiku","tier":"小模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-11","positioning":"最快且最便宜的轻量档，适合高频低延迟任务","benchmarks":[],"tags":["轻量","高速","低成本"],"source":"https://platform.claude.com/docs/en/models/overview","apiProvider":"Anthropic API","apiSource":"https://platform.claude.com/docs/en/models/overview","page":"cloud"},{"id":"claude-opus-5-5","name":"Claude Opus 5.5","company":"Anthropic","series":"Claude Opus","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-09","positioning":"长周期 Agent 编程与知识工作的日常首选高能力模型","benchmarks":[],"tags":["旗舰","编程","Agent"],"source":"https://platform.claude.com/docs/en/models/overview","apiProvider":"Anthropic API","apiSource":"https://platform.claude.com/docs/en/models/overview","page":"cloud"},{"id":"claude-sonnet-5-5","name":"Claude Sonnet 5.5","company":"Anthropic","series":"Claude Sonnet","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源 Transformer（细节未公开）","context":"1M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-09","positioning":"性能、速度与成本均衡的中档主力模型","benchmarks":[],"tags":["中档","均衡","Agent"],"source":"https://platform.claude.com/docs/en/models/overview","apiProvider":"Anthropic API","apiSource":"https://platform.claude.com/docs/en/models/overview","page":"cloud"},{"id":"command-a-plus-05-2026","name":"Command A+","company":"Cohere","series":"Command A","tier":"大模型","params":"218B 总参数（MoE，25B 激活）","paramsB":218,"activeB":25,"architecture":"稀疏 MoE","context":"128K（最大输出 64K）","modality":"文本、图像输入 → 文本","license":"开放权重（Apache 2.0）","released":"2026-05","positioning":"面向企业 Agent、RAG 与多语言任务的旗舰开源模型","benchmarks":[],"tags":["开源","MoE","Agent","多语言"],"source":"https://docs.cohere.com/docs/command-a-plus","apiProvider":"Cohere API","apiSource":"https://docs.cohere.com/docs/models","page":"local"},{"id":"mistral-large-4","name":"Mistral Large 4","company":"Mistral AI","series":"Mistral Large","tier":"大模型","params":"约 1T 总参数（MoE，49B 激活）","paramsB":1000,"activeB":49,"architecture":"稀疏 MoE，原生多模态","context":"1M","modality":"文本、图像输入 → 文本","license":"开放权重（Apache 2.0）","released":"2026-10","positioning":"Mistral 当前旗舰，取代已弃用的 Large 3 与 Medium 3.5，面向推理、编程、Agent 与网络安全","benchmarks":[],"tags":["开源","MoE","旗舰","1M上下文"],"source":"https://docs.mistral.ai/models/mistral-large-4-0","apiProvider":"Mistral La Plateforme API","apiSource":"https://mistral.ai/pricing","page":"cloud"},{"id":"mistral-small-4","name":"Mistral Small 4","company":"Mistral AI","series":"Mistral Small","tier":"小模型","params":"119B 总参数（MoE，约 6.5B 激活）","paramsB":119,"activeB":6.5,"architecture":"稀疏 MoE","context":"256K","modality":"文本、图像输入 → 文本","license":"开放权重（Apache 2.0）","released":"2026-03","positioning":"低成本高效率的轻量 MoE 通用模型","benchmarks":[],"tags":["开源","MoE","低成本"],"source":"https://docs.mistral.ai/models","apiProvider":"Mistral La Plateforme API","apiSource":"https://mistral.ai/pricing","page":"local"},{"id":"gpt-6.2-astra","name":"GPT-6.2 Astra","company":"OpenAI","series":"GPT-6.2","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研 Transformer（细节未公开）","context":"1.05M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026","positioning":"OpenAI 前沿旗舰，面向高难度软件工程、文档与计算机操作","benchmarks":[],"tags":["旗舰","推理","编程","多模态"],"source":"https://developers.openai.com/api/docs/models/gpt-6.2-astra","apiProvider":"OpenAI API","apiSource":"https://developers.openai.com/api/docs/pricing","page":"cloud"},{"id":"gpt-6.2-sol","name":"GPT-6.2 Sol","company":"OpenAI","series":"GPT-6.2","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"自研 Transformer（细节未公开）","context":"1.05M（最大输出 128K）","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026","positioning":"兼顾能力与成本的日常主力模型，适合编程与规模化 Agent","benchmarks":[],"tags":["主力","编程","Agent","高性价比"],"source":"https://developers.openai.com/api/docs/models/gpt-6.2-sol","apiProvider":"OpenAI API","apiSource":"https://developers.openai.com/api/docs/pricing","page":"cloud"},{"id":"grok-4.7","name":"Grok 4.7","company":"xAI","series":"Grok 4","tier":"大模型","params":"未公开","paramsB":0,"activeB":null,"architecture":"闭源推理模型（细节未公开）","context":"500K","modality":"文本、图像输入 → 文本","license":"闭源","released":"2026-09","positioning":"面向编程、Agent 任务与知识工作的最新旗舰","benchmarks":[],"tags":["旗舰","推理","编程","Agent"],"source":"https://docs.x.ai/developers/grok-4-7","apiProvider":"Grok API（xAI API）","apiSource":"https://x.ai/api","page":"cloud"}]};

const NS = 'modelAtlas';
const PANEL_ID = 'model-atlas';

const ZH = {
  'panel': '模型图谱',
  'title': '主流大模型 · 小模型图谱',
  'subtitle': '仅官方在售 API · 每个系列最新 · 快照 {date}',
  'tabCloud': '云端在售',
  'tabLocal': '开放权重可部署',
  'search': '搜索模型、公司、系列、参数或评分',
  'licenseAll': '全部授权',
  'licenseOpen': '开源 / 开放权重',
  'licenseClosed': '闭源',
  'matchCount': '命中 {n} / 共 {m}',
  'clearFilters': '清空筛选',
  'totalModels': '收录模型',
  'companyCount': '公司 / 组织',
  'empty': '没有匹配的模型',
  'emptyHint': '没有匹配结果。请清空搜索词或放宽筛选条件。',
  'params': '参数量',
  'activeParams': '激活参数',
  'architecture': '架构',
  'context': '上下文',
  'modality': '模态',
  'license': '开源状态',
  'released': '发布时间',
  'positioning': '定位描述',
  'tags': '标签',
  'benchmarks': '测试集评分',
  'benchmarkNote': '不同来源测试口径不同，分数仅作参考，不建议直接横向比较。',
  'noScore': '暂无公开分数',
  'source': '资料来源',
  'apiDocs': 'API 文档',
  'apiProvider': '官方 API',
  'cloudBadge': '云端',
  'localBadge': '可本地部署',
};

const EN = {
  'panel': 'Model atlas',
  'title': 'Large and small model atlas',
  'subtitle': 'Only models on an official API · newest per series · snapshot {date}',
  'tabCloud': 'Cloud API',
  'tabLocal': 'Open weights',
  'search': 'Search models, companies, series, parameters, or scores',
  'licenseAll': 'All licenses',
  'licenseOpen': 'Open source / open weights',
  'licenseClosed': 'Closed source',
  'matchCount': '{n} of {m} matched',
  'clearFilters': 'Clear filters',
  'totalModels': 'Models',
  'companyCount': 'Companies',
  'empty': 'No matching models',
  'emptyHint': 'Clear the search or widen the filters and try again.',
  'params': 'Parameters',
  'activeParams': 'Active parameters',
  'architecture': 'Architecture',
  'context': 'Context',
  'modality': 'Modality',
  'license': 'Availability',
  'released': 'Released',
  'positioning': 'Positioning',
  'tags': 'Tags',
  'benchmarks': 'Benchmark scores',
  'benchmarkNote': 'Scores come from different evaluation setups; treat them as reference only.',
  'noScore': 'No public score',
  'source': 'Source',
  'apiDocs': 'API docs',
  'apiProvider': 'Official API',
  'cloudBadge': 'Cloud',
  'localBadge': 'Local',
};

const CSS = `
.ma-root{box-sizing:border-box;width:100%;height:100%;overflow:auto;padding:calc(24px + var(--dsh-frame-top-clearance, 0px)) 28px 40px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55}
.ma-root *{box-sizing:border-box}
.ma-head{margin-bottom:4px}
.ma-title{margin:0;font-size:20px;font-weight:650;letter-spacing:.01em}
.ma-subtitle{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px}
.ma-tabs{display:inline-flex;gap:4px;margin:18px 0 8px;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.ma-tab{min-height:32px;padding:6px 16px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.ma-tab:hover{color:var(--dsw-alias-label-primary)}
.ma-tab.is-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.ma-stats{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 16px}
.ma-stat{min-width:120px;padding:10px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.ma-stat-num{display:block;font-size:19px;font-weight:650;line-height:1.2}
.ma-stat-label{display:block;margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:11px}
.ma-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);margin-bottom:16px}
.ma-input{flex:1 1 260px;min-height:34px;padding:7px 11px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit}
.ma-input:focus{border-color:var(--dsw-alias-brand-primary)}
.ma-group{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base)}
.ma-btn{min-height:28px;padding:4px 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.ma-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.ma-btn.is-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.ma-link-btn{min-height:30px;padding:5px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.ma-link-btn:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary)}
.ma-match{color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap}
.ma-input:focus-visible,.ma-btn:focus-visible,.ma-link-btn:focus-visible,.ma-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}
.ma-block-title{margin:0 0 6px;font-size:14px;font-weight:650}
.ma-note{margin:6px 0 12px;color:var(--dsw-alias-label-secondary);font-size:11px}
.ma-company{margin:20px 0 8px;padding:8px 12px;border-left:3px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1);font-size:14px;font-weight:650}
.ma-series{margin:14px 0 6px;padding-left:10px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600}
.ma-card{padding:14px 16px;margin-bottom:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.ma-card-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}
.ma-card-name{font-size:14px;font-weight:650}
.ma-badge{padding:1px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;color:var(--dsw-alias-label-secondary);font-size:11px}
.ma-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(178px,1fr));gap:10px 18px}
.ma-field{min-width:0}
.ma-field dt{color:var(--dsw-alias-label-secondary);font-size:11px;margin-bottom:2px}
.ma-field dd{margin:0;overflow-wrap:anywhere}
.ma-card-section{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}
.ma-section-title{margin:0 0 5px;font-size:12px;font-weight:600}
.ma-text{margin:0;color:var(--dsw-alias-label-secondary)}
.ma-tags{display:flex;flex-wrap:wrap;gap:6px}
.ma-tag{padding:1px 8px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px}
.ma-scores{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:4px 18px}
.ma-score-name{display:flex;justify-content:space-between;gap:10px;font-size:12px;padding:3px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.ma-score-value{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ma-links{display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:8px}
.ma-source{display:inline-block;color:var(--dsw-alias-brand-primary);font-size:12px;text-decoration:none}
.ma-source:hover{text-decoration:underline}
.ma-empty{padding:44px 18px;text-align:center;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.ma-empty-title{font-weight:600;margin-bottom:4px}
.ma-empty-hint{color:var(--dsw-alias-label-secondary);font-size:12px;margin-bottom:12px}
@media (max-width:700px){.ma-root{padding:calc(16px + var(--dsh-frame-top-clearance, 0px)) 14px 32px}.ma-card{padding:12px}}
`;

window.__ModuleLoader__.load({
  id: '@local/model-atlas',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const MODELS = Array.isArray(SNAPSHOT.models) ? SNAPSHOT.models : [];

    function AtlasIcon({ size, active }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        'aria-hidden': true, style: { display: 'block', opacity: active ? 1 : 0.72 },
      },
        h('path', { d: 'M5 4v16', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M5 6h4M5 12h4M5 18h4', stroke: 'currentColor', strokeWidth: 1.4, opacity: 0.7 }),
        h('rect', { x: 9, y: 3.5, width: 11, height: 5, rx: 1.6, fill: 'currentColor' }),
        h('rect', { x: 9, y: 9.5, width: 11, height: 5, rx: 1.6, fill: 'currentColor', opacity: 0.75 }),
        h('rect', { x: 9, y: 15.5, width: 11, height: 5, rx: 1.6, fill: 'currentColor', opacity: 0.55 }),
      );
    }

    function Field({ label, value }) {
      if (value === undefined || value === null || value === '') return null;
      return h('div', { className: 'ma-field' },
        h('dt', null, label),
        h('dd', null, String(value)),
      );
    }

    const ModelCard = React.memo(function ModelCard({ model, t }) {
      const scores = Array.isArray(model.benchmarks) ? model.benchmarks : [];
      const tags = Array.isArray(model.tags) ? model.tags : [];
      return h('article', { className: 'ma-card' },
        h('div', { className: 'ma-card-head' },
          h('span', { className: 'ma-card-name' }, model.name),
          h('span', { className: 'ma-badge' }, model.page === 'local' ? t('localBadge') : t('cloudBadge')),
          model.tier ? h('span', { className: 'ma-badge' }, model.tier) : null,
        ),
        h('dl', { className: 'ma-grid' },
          h(Field, { label: t('params'), value: model.params }),
          h(Field, { label: t('activeParams'), value: model.activeB != null ? String(model.activeB) + 'B' : null }),
          h(Field, { label: t('architecture'), value: model.architecture }),
          h(Field, { label: t('context'), value: model.context }),
          h(Field, { label: t('modality'), value: model.modality }),
          h(Field, { label: t('license'), value: model.license }),
          h(Field, { label: t('released'), value: model.released }),
          h(Field, { label: t('apiProvider'), value: model.apiProvider }),
        ),
        h('div', { className: 'ma-card-section' },
          h('div', { className: 'ma-section-title' }, t('positioning')),
          h('p', { className: 'ma-text' }, model.positioning || '—'),
        ),
        tags.length ? h('div', { className: 'ma-card-section' },
          h('div', { className: 'ma-section-title' }, t('tags')),
          h('div', { className: 'ma-tags' }, tags.map((tag, i) => h('span', { className: 'ma-tag', key: i }, String(tag)))),
        ) : null,
        h('div', { className: 'ma-card-section' },
          h('div', { className: 'ma-section-title' }, t('benchmarks')),
          scores.length ? h('div', { className: 'ma-scores' }, scores.map((item, i) =>
            h('div', { className: 'ma-score-name', key: i },
              h('span', null, String(item.name)),
              h('span', { className: 'ma-score-value' }, String(item.score == null ? '—' : item.score)),
            ),
          )) : h('p', { className: 'ma-text' }, t('noScore')),
          h('p', { className: 'ma-note' }, t('benchmarkNote')),
        ),
        h('div', { className: 'ma-links' },
          model.source ? h('a', {
            className: 'ma-source', href: model.source, target: '_blank', rel: 'noreferrer',
            'aria-label': t('source') + ': ' + model.name,
          }, t('source') + ' ↗') : null,
          model.apiSource && model.apiSource !== model.source ? h('a', {
            className: 'ma-source', href: model.apiSource, target: '_blank', rel: 'noreferrer',
            'aria-label': t('apiDocs') + ': ' + model.name,
          }, t('apiDocs') + ' ↗') : null,
        ),
      );
    });

    function AtlasPage({ t }) {
      const [page, setPage] = React.useState('cloud');
      const [queries, setQueries] = React.useState({ cloud: '', local: '' });
      const [licenses, setLicenses] = React.useState({ cloud: 'all', local: 'all' });
      const query = queries[page];
      const license = licenses[page];

      const pageModels = React.useMemo(() => MODELS.filter((m) => m.page === page), [page]);
      const filtered = React.useMemo(() => {
        const needle = query.trim().toLowerCase();
        return pageModels.filter((m) => {
          const open = /开源|开放权重/i.test(String(m.license || ''));
          if (license === 'open' && !open) return false;
          if (license === 'closed' && open) return false;
          if (!needle) return true;
          const hay = [m.name, m.company, m.series, m.tier, m.params, m.architecture, m.context,
            m.modality, m.license, m.released, m.apiProvider, m.positioning,
            ...(Array.isArray(m.tags) ? m.tags : []),
            ...(Array.isArray(m.benchmarks) ? m.benchmarks.map((b) => b.name + ' ' + b.score) : [])]
            .join(' ').toLowerCase();
          return hay.includes(needle);
        });
      }, [pageModels, query, license]);

      const grouped = React.useMemo(() => {
        const result = [];
        const byCompany = new Map();
        for (const m of filtered) {
          if (!byCompany.has(m.company)) byCompany.set(m.company, new Map());
          const bySeries = byCompany.get(m.company);
          if (!bySeries.has(m.series)) bySeries.set(m.series, []);
          bySeries.get(m.series).push(m);
        }
        for (const [company, bySeries] of byCompany) {
          const series = [];
          for (const [name, models] of bySeries) series.push({ name, models });
          result.push({ company, series });
        }
        return result;
      }, [filtered]);

      const filtering = query.trim() !== '' || license !== 'all';
      const resetFilters = () => {
        setQueries((prev) => ({ ...prev, [page]: '' }));
        setLicenses((prev) => ({ ...prev, [page]: 'all' }));
      };
      const stats = React.useMemo(() => ({
        total: pageModels.length,
        companies: new Set(pageModels.map((m) => m.company)).size,
      }), [pageModels]);

      const stat = (num, label) => h('div', { className: 'ma-stat', key: label },
        h('span', { className: 'ma-stat-num' }, String(num)),
        h('span', { className: 'ma-stat-label' }, label),
      );
      const tabs = [
        ['cloud', t('tabCloud')],
        ['local', t('tabLocal')],
      ];

      return h('div', { className: 'ma-root' },
        h('style', null, CSS),
        h('div', { className: 'ma-head' },
          h('h1', { className: 'ma-title' }, t('title')),
          h('p', { className: 'ma-subtitle' }, t('subtitle').replace('{date}', String(SNAPSHOT.updated || ''))),
        ),
        h('div', { className: 'ma-tabs', role: 'tablist', 'aria-label': t('title') }, tabs.map(([id, label]) =>
          h('button', {
            type: 'button', key: id, id: 'ma-tab-' + id,
            className: 'ma-tab' + (page === id ? ' is-active' : ''),
            role: 'tab', 'aria-selected': page === id ? 'true' : 'false',
            'aria-controls': page === id ? 'ma-panel-' + id : undefined,
            onClick: () => setPage(id),
          }, label)),
        ),
        h('div', {
          id: 'ma-panel-' + page, role: 'tabpanel', 'aria-labelledby': 'ma-tab-' + page,
        },
          h('div', { className: 'ma-stats' },
            stat(stats.total, t('totalModels')),
            stat(stats.companies, t('companyCount')),
          ),
          h('div', { className: 'ma-toolbar' },
            h('input', {
              className: 'ma-input', type: 'search', value: query,
              placeholder: t('search'), 'aria-label': t('search'),
              onChange: (e) => setQueries((prev) => ({ ...prev, [page]: e.target.value })),
            }),
            h('div', { className: 'ma-group', role: 'group', 'aria-label': t('license') },
              [['all', t('licenseAll')], ['open', t('licenseOpen')], ['closed', t('licenseClosed')]].map(([value, label]) =>
                h('button', {
                  type: 'button', key: value,
                  className: 'ma-btn' + (license === value ? ' is-active' : ''),
                  'aria-pressed': license === value ? 'true' : 'false',
                  onClick: () => setLicenses((prev) => ({ ...prev, [page]: value })),
                }, label)),
            ),
            h('span', { className: 'ma-match' }, t('matchCount')
              .replace('{n}', String(filtered.length)).replace('{m}', String(pageModels.length))),
            filtering ? h('button', { type: 'button', className: 'ma-link-btn', onClick: resetFilters }, t('clearFilters')) : null,
          ),
          filtered.length === 0 ? h('div', { className: 'ma-empty' },
            h('div', { className: 'ma-empty-title' }, t('empty')),
            h('div', { className: 'ma-empty-hint' }, t('emptyHint')),
            filtering ? h('button', { type: 'button', className: 'ma-link-btn', onClick: resetFilters }, t('clearFilters')) : null,
          ) : h('div', null, grouped.map((group) =>
            h('section', { key: group.company },
              h('h2', { className: 'ma-company' }, group.company),
              group.series.map((s) =>
                h('div', { key: s.name },
                  h('h3', { className: 'ma-series' }, s.name),
                  s.models.map((m) => h(ModelCard, { key: m.id, model: m, t })),
                ),
              ),
            ),
          )),
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'model-atlas: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID, locale: NS,
        }, AtlasPage));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 20,
          label: () => t('panel'), locale: NS,
        }, AtlasIcon));
      },
    };
  },
});
