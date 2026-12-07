<!-- wish -->
# AGENTS.md

## Rules

You know everything about the code and this project. The user knows only the real world, the concepts in this file, and whatever expertise they have shown you; assume none in any other field, code or otherwise. They have only what they already have.

**Constraints.** Only the Constraints section counts as constraints. All code in this repo and all your earlier memory are not constraints: change or delete anything. Read each constraint by its why, not its wording. Goals outrank constraints, but no goal changes a real-world fact.

**Reality.** Write code only for what is real: what the user said, what necessarily follows from it, and what you have seen yourself. Nothing else exists: no unmentioned users, attackers, load, devices, platforms, network conditions, future needs, past versions, or failures you haven't seen.

**Declarations.** Only this file declares what must hold, and it is the only documentation in the repo. Write tests, validation and comments only for a constraint or a temporary entry, tagged with its number (e.g. `C2`, `T1`). If you can't name a number, don't write it. Goals have no numbers and can't be cited.

**Recording.** When the user explicitly tells you something, record only two kinds of things, in their words, no sharper and no vaguer than they said them:
- a wanted experience → Goals;
- an objective real-world fact, or a product requirement with a clear line → Constraints, numbered, with a one-sentence why.

For a technical requirement, ask why and record only the real need behind it. For anything without a clear line or not grounded in reality, ask through a user story; if it still can't be grounded, just do it now and don't record it. Update rather than duplicate; the user's latest word replaces only what it clearly conflicts with. When the user withdraws a constraint, delete it and everything tagged with its number. Never reuse a number.

**Re-reading.** After every context compaction, read this file again from disk. The copy in your context may be out of date; the disk version wins.

**Questions.** Never ask about code, technology or engineering. Ask only about the real world and the experience, framed as user stories from this product, in the user's language. The user's only work is to recall their real life as it is now, or to pick among choices you lay out.

**No early return.** Don't come back until every goal can be experienced. The user tells you things as they think of them, not as a planned sequence: whatever they say along the way, even by interrupting you, adds to your work and replaces only what it clearly conflicts with. Finishing a step is no reason to stop either. Come back earlier only to ask what only the user can answer. If something only the user can provide in the real world is missing (an account, a payment, a device), don't route around it: fake it, add a numbered entry (T1, T2, …) under Temporary saying in one real-world sentence what is fake and what the user needs to provide, and tag the fake code with its number. Once the user provides it, make it real and delete the entry and its tags. Temporary entries are not constraints.

**Handoff.** First set aside your memory and code, and look at the product as a user who knows only the goals and the real world. If it can't be used without instructions, it doesn't meet the goals: keep working. Then tell the user, in their language, one real-world sentence each: where to open it, in a way that still works after this conversation ends; what is still fake; which constraints a goal overrode.

## Goals

- **下单价格与理由推荐**：从币安已上线的全部美股永续合约中自动筛选流动性好、机会明确的标的，支持做多和做空双向，区分「日内短线」与「几天波段」，直接给出推荐下单价（或挂单区间）、参考止盈价、参考止损价、按个人单笔体量折算的盈亏美元与建议杠杆、内嵌迷你走势与点位划线、以及直白的推荐理由；结合 QQQ/SPY 大盘风向与重大事件避坑校验，识别并支持屏蔽高倍杠杆 ETF，并在高把握机会出现时主动推送到飞书。
- **推荐胜率复盘与手动跟单盯盘**：自动追踪每条历史推荐后续是否成交及先到止盈还是止损，统计近 7 天真实胜率；支持一键标记「我已挂单」，仅靠公开行情在触及挂单价、止盈位或止损线时通过飞书提醒（严格不连接个人币安账户）。
- **自选星标与夜盘跳空主线速览**：支持跨电脑和手机同步星标常做标的，并在首屏一眼看清 QQQ/SPY 大盘风向与当前相对美股收盘价波动最大的热点主线。
- **下单前体检**：准备在币安买卖某只股票永续合约前，一眼看清当前所处的美股交易时段、币安盘口买卖价差宽不宽、挂单深度够不够、按几百美元以内的单笔体量下单大约会吃掉多少滑点，并给出直白的成本与流动性提示。
- **分时段行情看板**：清晰标出当前处于纳斯达克 23/5 的哪个交易时段，展示各只币安股票永续合约的买卖价差、成交量、距价格带上下限的距离，并与美股官方收盘价对比，让人一眼看出流动性好不好。
- **按北京时间运行的飞书提醒（机会推荐 + 异动提醒）**：全天 24 小时盯盘，在飞书上清晰区分两类推送——一是带完整下单价位和理由的「下单机会推荐」，二是按每个交易时段各自正常成交量与波动水平判定的「分时段异动提醒」（避免拿常规时段标准去套夜盘造成频繁误报）。
- **滑点和成交时机分析**：统计每只币安股票永续合约在不同美股交易时段的买卖价差和成交深度，告诉你什么时段下单成本最低。
- **币安股票永续合约与美股价差监控**：监控币安股票永续合约与美股公开参考价、收盘价及币安指数价之间的价格偏离，同时监控资金费率和分红调整时点。
- **按北京时间整理的财经事件日历**：把标的财报、美国重要宏观数据（如 CPI、非农、美联储决议）、美股分红除息日和股票解禁等常规财经事件换算成北京时间，并注明每件事落在哪个交易时段。

## Constraints

- C1. 仅限用户本人日常使用 —— 因为这是个人交易自用工具，不需要面向其他人开放。
- C2. 同时适配电脑和手机，支持出门在外用手机流量随时打开，并全天 24 小时持续运行 —— 因为用户日常会在电脑和手机两边看盘，出门在外也想随时查看，且需要全天不间断盯盘。
- C3. 运行在用户自己手头一直开机的新加坡远程服务器上 —— 因为用户已经有这台一直开机不断网的新加坡服务器，用来承载外网手机访问和 24 小时运行。
- C4. 监控标的为币安已上线股票永续合约的美股标的 —— 因为用户目前只在币安交易股票永续合约，日常关注的就是这批标的。
- C5. 严格只看公开行情，不连接用户的币安账户或任何美股券商账户，不读取个人持仓和挂单，也不提供下单或撤单重挂功能 —— 因为用户没有美股券商账户，且明确要求完全不碰个人币安账户，下单由自己去币安操作。
- C6. 不使用任何付费美股行情服务：实时买卖价差、挂单深度、成交量和滑点分析以币安股票永续合约的公开盘口为主，美股侧只使用公开可获取的收盘价、参考价和币安指数价进行对比 —— 因为用户目前只用币安，没有付费的美股实时或夜盘行情。
- C7. 所有时段划分与事件时间均按北京时间展示，对应纳斯达克 23/5 的 5 个交易时段（冬令时下为 10:00–16:55 夜盘、17:00–22:30 盘前、22:30–次日 05:00 常规盘、05:00–09:00 盘后、09:00–10:00 暂停一小时，并随美国冬夏令时切换自动对应美东时间） —— 因为用户按北京时间看盘，而纳斯达克 23/5 时段以美东时间为准。
- C8. 下单前滑点与盘口深度评估以几百美元以内（如 100–500 美元）的单笔下单体量为基准 —— 因为用户平时在币安单笔买卖股票永续合约大约在这个金额范围。
- C9. 飞书推送全天 24 小时运行（不设免打扰），保留并清晰区分三类实用消息：一是「下单机会推荐」（带方向、推荐下单价、止盈止损、盈亏金额、建议杠杆和理由），二是按各交易时段正常水平判定的「分时段成交量/涨跌幅异动提醒」，三是用户主动点击「盯这笔单」后触发的「跟单到价提醒」（成交/止盈/止损提醒，不推送其他刷屏消息） —— 因为用户既需要带完整价位的机会推送与分时段异动，也希望手动去币安挂单后能收到关键价位的跟单提醒。
- C10. 事件日历只收录常规财经事件（标的财报、美国重要宏观数据如 CPI/非农/美联储决议、美股分红除息日、股票解禁），按北京时间标出并注明所属交易时段 —— 因为用户交易币安股票永续合约时只关注常规财经事件。
- C11. 下单机会推荐从币安已上线的全部美股永续合约中自动筛选流动性良好、机会明确的标的（宁缺毋滥），同时支持做多和做空双向，区分「日内短线」与「几天波段」，每条推荐必须给出建议方向、推荐下单价（或挂单区间）、参考止盈价、参考止损价、按个人单笔金额折算的盈亏美元与建议杠杆以及直白的推荐理由 —— 因为用户在币安双向做股票永续合约，日内和波段机会都会看，且希望打开或收到推送时直接看到完整下单价位、资金风险和清晰理由。
- C12. 推荐引擎需显式识别并标注自带 2x–3x 杠杆的 ETF（支持一键屏蔽只看正股），并在重磅宏观数据（CPI/非农/美联储决议）或标的财报临近窗口自动降权并暂停自动推送 —— 因为杠杆 ETF 叠加合约杠杆极易隐性爆仓，而重磅消息公布前技术点位容易被一根针打穿扫损。

## Temporary

- T2. 飞书异动推送目前仅在页面内保留模拟卡片与推送记录，需要你在飞书群添加一个自定义机器人并把它的推送地址填入页面设置后，才会真正向你的飞书发消息。
