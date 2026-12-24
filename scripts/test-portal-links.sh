#!/usr/bin/env bash
# scripts/test-portal-links.sh
#
# 校验 barryai.cn 门户首页：品牌名、卡片清单和顺序、站内锚点、没有旧入口，
# 也没有把本机路径或带钥匙的链接带出来。发布首页之前先跑这个，不过就不上传。
#
# 首页加减卡片、换顺序或改网址时，同一次改下面的 EXPECTED。
#
# 用法：bash scripts/test-portal-links.sh [portal-index.html]

set -uo pipefail

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd -P )"
PAGE="${1:-$SCRIPT_DIR/../index.html}"
EXPECTED="/token-gpu/ /token-volume/ /briefs/ /ai-news/ /earnings/ /reader/ /rs-agent/ /research/ /random/blocks/ /texas/"

PASS=0; FAIL=0
ok()  { printf '  ✓ %s\n' "$1"; PASS=$(( PASS + 1 )); }
bad() { printf '  ✗ %s\n' "$1"; FAIL=$(( FAIL + 1 )); }
check(){ if [ "$1" = "0" ]; then ok "$2"; else bad "$2"; fi; }

echo "门户首页链接检查：$PAGE"
echo ""

[ -f "$PAGE" ]; check $? "首页文件存在"
[ -f "$PAGE" ] || { echo "通过 $PASS，失败 $FAIL"; exit 1; }

grep -q '<title>BARRY RS</title>' "$PAGE" \
  && grep -q '<h1 id="hero-title" class="rise d2">BARRY RS</h1>' "$PAGE" \
  && grep -q '<p>BARRY RS</p>' "$PAGE"
check $? "首页品牌名称统一使用全大写 BARRY RS"

grep -q 'rel="icon".*%3EBARRY%3C%2Ftext%3E.*%3ERS%3C%2Ftext%3E' "$PAGE"
check $? "浏览器 favicon 复用左上角 Barry RS 标识"

grep -q 'href="#projects"' "$PAGE" && grep -q 'id="projects"' "$PAGE"
check $? "导航「项目」锚点有效"

# 卡片清单和顺序跟 EXPECTED 一致，右上角的总数、每张卡的编号也对得上
actual="$(grep -o 'class="card" href="[^"]*"' "$PAGE" | sed 's/.*href="//; s/"$//' | paste -sd ' ' -)"
[ "$actual" = "$EXPECTED" ]
check $? "项目卡和顺序符合约定（现在是：${actual}）"

n="$(printf '%s\n' $EXPECTED | wc -l | tr -d ' ')"
numbers="$(grep -o '<p class="card-top"><span>[0-9]*</span><span>[^<]*</span>' "$PAGE" | sed -E 's/.*<span>([0-9]+)<\/span><span>([^<]*)<.*/\1 \2/')"
want="$(i=0; for path in $EXPECTED; do i=$(( i + 1 )); printf '%02d %s\n' "$i" "$path"; done)"
[ "$numbers" = "$want" ] && grep -q "<span>项目</span><span>$(printf '%02d' "$n")</span>" "$PAGE"
check $? "编号、卡片上写的地址、项目总数和卡片一致"

grep -q '<h3>Token量与分布看板</h3>' "$PAGE"
check $? "/token-volume/ 卡片标题为「Token量与分布看板」"

# 卡片精简（2026-11-21）：标题下最多两行，只有 01 保留副标题，其余只留一行范围/能力/内容。
desc_count="$(grep -c 'class="desc"' "$PAGE")"
[ "$desc_count" -eq 1 ] && grep -q '大模型 <span class="keep">Token</span> 成本与 GPU 租赁基准的统一跟踪' "$PAGE"
check $? "项目卡只有 Token + GPU 保留副标题"

rows_ok=1
while IFS= read -r n; do [ "$n" -le 1 ] || rows_ok=0; done < <(awk '/<a class="card"/{c=0} /class="row"/{c++} /<\/a>/{if(c) print c; c=0}' "$PAGE")
[ "$rows_ok" -eq 1 ]
check $? "每张项目卡最多一行信息"

! grep -q '<b>barryai\.cn/briefs/agent</b>' "$PAGE" \
  && ! grep -q '<b>barryai\.cn/research</b>' "$PAGE"
check $? "AI 研究工作台与 AI Research OS 不再展示访问地址行"

! grep -q 'gpu.latest.neo_h100\|ornn.latest.b200' "$PAGE"
check $? "Token + GPU 卡片不再引用旧的 H100 / Ornn 序列"

! grep -q "p.cn_share" "$PAGE"
check $? "Token量与分布卡片不再展示中国模型份额"

# 旧地址：briefs 子域已废弃，/openrouter/ 12-02 改名 /token-volume/，只留跳转
! grep -q 'href="https://briefs\.barryai\.cn\|href="/openrouter/' "$PAGE"
check $? "没有链接指向旧的 briefs 子域或 /openrouter/"

! grep -q '<b>briefs\.barryai\.cn</b>' "$PAGE"
check $? "CTA 说明文案不再宣传 briefs 子域"

# 所有站内锚点都要有对应的 id
missing=""
while IFS= read -r anchor; do
  grep -q "id=\"${anchor}\"" "$PAGE" || missing="$missing $anchor"
done < <(grep -o 'href="#[a-zA-Z0-9_-]*"' "$PAGE" | sed 's/href="#//; s/"//' | sort -u)
[ -z "$missing" ]; check $? "所有站内锚点都有对应 id（缺失:${missing:- 无}）"

# 首页和镜像都是公开的
! grep -qE '/Users/|\.hermes|[?&](key|token|secret)=|127\.0\.0\.1|localhost' "$PAGE"
check $? "没有带出本机路径、本机地址或带钥匙的链接"

echo ""
printf '通过 %d，失败 %d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
