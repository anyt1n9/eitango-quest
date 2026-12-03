import { test, expect, Page } from "@playwright/test";

/**
 * 主要な画面をひととおり操作する。
 *
 * 画面をまたいだときにだけ壊れるもの（状態の持ち越し、遷移、遅延読み込み）を
 * 対象にする。1画面の中の細かい描画は tests/*.render.test.tsx が見ている。
 */

/** 学習の記録を仕込む。習得済み・苦手単語・期日超過の復習 */
async function seedProgress(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    const solved: Record<string, unknown> = {};
    const srs: Record<string, unknown> = {};
    const wrong: string[] = [];
    for (let i = 1; i <= 250; i++) {
      solved["j" + i] = { correctCount: 3, attemptCount: 3 };
      srs["j" + i] = { box: 3, dueDate: "2020-01-01", lastReview: "2020-01-01", reps: 3, lapses: 0 };
    }
    for (let i = 251; i <= 280; i++) wrong.push("j" + i);
    localStorage.setItem("quest_solved_history", JSON.stringify(solved));
    localStorage.setItem("quest_srs", JSON.stringify(srs));
    localStorage.setItem("quest_wrong_words", JSON.stringify(wrong));
  });
  await page.reload();
  await waitForVocabulary(page);
}

/** 出題を最後まで解いて結果画面を出す（答えはいつも先頭の選択肢） */
async function finishQuiz(page: Page) {
  for (let i = 0; i < 80; i++) {
    if (await page.locator("#quiz_result_card").count()) break;
    const next = page.locator("#btn_next_question");
    if (await next.isVisible().catch(() => false)) {
      await next.click();
      continue;
    }
    const option = page.locator("#quiz_options_container button").first();
    if (await option.isEnabled().catch(() => false)) await option.click();
    await page.waitForTimeout(200);
  }
  await expect(page.locator("#quiz_result_card")).toBeVisible();
}

/** 画面下のタブを押す */
async function goTab(page: Page, tab: "today" | "search" | "learn" | "records" | "menu") {
  await page.locator(`#tab_${tab}`).click();
}

/** 単語データは遅延読み込みなので、「今日」の画面が出るまで待つ */
async function waitForVocabulary(page: Page) {
  await expect(page.locator("#vocabulary_loading_screen")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("#btn_junior_reverse")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
});

test("単語データを読み込んで「今日」の画面が出る", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
});

test("学習アドバイスが習得状況を反映する", async ({ page }) => {
  await seedProgress(page);
  await goTab(page, "records");
  await page.locator("#btn_get_advice").click();
  // APIキーの有無にかかわらず、実際の記録の数字が出る
  await expect(page.getByText(/習得済みは\d+語/)).toBeVisible();
  await expect(page.locator("#advice_source")).toBeVisible();
});

test("文法ガイドを開いて練習問題を解ける", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "learn");
  await page.locator("#learn_open_grammar").click();

  const list = page.locator('[data-testid="grammar_topic_list"] button');
  await expect(list.first()).toBeVisible({ timeout: 30_000 });
  expect(await list.count()).toBeGreaterThanOrEqual(34);

  await page.locator("#grammar_topic_g_present_perfect").click();
  await expect(page.locator('[data-testid="grammar_sections"]')).toBeVisible();
  await expect(page.locator('[data-testid="grammar_examples"]')).toBeVisible();
  await expect(page.locator('[data-testid="grammar_questions"]')).toBeVisible();
  // その文法が出てくる長文へ辿れる
  await expect(page.locator('[data-testid="grammar_readings"] li').first()).toBeVisible();

  await page.locator("#grammar_q0_opt0").click();
  await expect(page.getByText(/正解/).first()).toBeVisible();
});

test("長文を読み、音読と文法の解説へ辿れる", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "learn");
  await page.locator("#learn_open_reading").click();

  await page.getByText("The Secret of the Old Library").first().click();
  await expect(page.locator("#passage_text_container")).toBeVisible();
  // 音読（この環境の Chromium は音声を持つ）
  await expect(page.locator("#btn_passage_read_all")).toBeVisible();
  await expect(page.locator("#btn_passage_read_0")).toBeVisible();

  // 本文に出てくる文法から解説へ跳ぶ
  const chip = page.locator('[data-testid="passage_grammar"] button').first();
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page.locator("#grammar_detail")).toBeVisible({ timeout: 30_000 });
});

test("長文の重要語を苦手単語に入れられる", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "learn");
  await page.locator("#learn_open_reading").click();
  await page.getByText("The Secret of the Old Library").first().click();

  // 右の重要語リストから1語選ぶ
  await page.locator('[id="passage_text_container"]').waitFor();
  await page.getByRole("button", { name: /beautiful/ }).first().click();
  await page.locator("#btn_reading_add_wrong").click();

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("quest_wrong_words") || "[]").length
  );
  expect(stored).toBeGreaterThan(0);
});

test("辞書で語義・語法を見て、文法の解説へ跳べる", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "search");
  await page.locator("#search_input_vocabulary").fill("tell");
  await page.getByText(/^tell$/).first().click();

  await expect(page.locator('[data-testid="sense_groups"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid="word_usage"]')).toBeVisible();

  const link = page.locator('[data-testid="usage_grammar_links"] button').first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  await expect(page.locator("#grammar_detail")).toBeVisible();
});

test("苦手単語の復習を形式を選んで始められる", async ({ page }) => {
  await seedProgress(page);
  await page.locator("#btn_start_review").click();
  await expect(page.locator('[data-testid="quiz_format_picker"]')).toBeVisible();
  await expect(page.locator('[data-testid="quiz_format_picker"] button')).toHaveCount(5);

  await page.locator("#review_format_spelling").click();
  await expect(page.locator('input[type="text"]').first()).toBeVisible();
});

test("今日の復習でも形式を選べる", async ({ page }) => {
  await seedProgress(page);
  // 復習が来ている日は「今日」の画面のいちばん上に入口が出る
  await page.locator("#dashboard_open_srs_review_btn").click();
  await expect(page.locator('[data-testid="quiz_format_picker"]')).toBeVisible();
  await page.locator("#review_format_sentence").click();
  await expect(page.locator("#sentence_quiz_options_grid")).toBeVisible();
});

test("日→英クイズで答えの綴りを見せない", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await page.locator("#btn_junior_reverse").click();

  const heading = page.locator("#quiz_running_card h2").first();
  await expect(heading).toBeVisible();
  const text = (await heading.textContent())?.trim() || "";
  // 出題は日本語訳。英字だけの見出し（＝答えの綴り）が出ていてはいけない
  expect(text).not.toMatch(/^[a-zA-Z\s'-]+$/);
});

test("画面ごとにURLが変わり、戻るでアプリが閉じない", async ({ page }) => {
  // ホーム画面に追加して使う（standalone）ため、端末の戻るで
  // 前の画面に戻らないとアプリごと閉じてしまう
  await page.goto("/");
  await waitForVocabulary(page);

  await goTab(page, "learn");
  await expect(page).toHaveURL(/\/learn$/);
  await page.locator("#learn_open_grammar").click();
  await expect(page).toHaveURL(/\/grammar$/);

  await page.locator("#grammar_topic_g_present_perfect").click();
  await expect(page).toHaveURL(/\/grammar\/g_present_perfect$/);

  // 項目を開いても履歴は積まない（項目を1つずつ遡らされない）
  await page.goBack();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.locator("#learn_page")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#btn_junior_reverse")).toBeVisible();
});

test("リンクから文法項目を直接開ける", async ({ page }) => {
  await page.goto("/grammar/g_present_perfect");
  await expect(page.locator("#grammar_detail")).toBeVisible({ timeout: 30_000 });
});

test("読んでいた長文は再読み込みしても開いたまま", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "learn");
  await page.locator("#learn_open_reading").click();
  await page.getByText("The Secret of the Old Library").first().click();
  await expect(page).toHaveURL(/\/reading\/p1$/);

  await page.reload();
  await expect(page.locator("#passage_text_container")).toBeVisible({ timeout: 30_000 });
});

test("アプリケーション説明は、利用規約と同じく1枚の画面で開く", async ({ page }) => {
  // 以前はフッターの中で開く小さなパネルだった。長い説明を読むには向かず、
  // URLを持てないので人に送ることもできなかった
  await page.goto("/");
  await waitForVocabulary(page);

  await goTab(page, "menu");
  await page.locator("#btn_about_app").click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole("heading", { name: /Eigorira（エイゴリラ）とは/ })).toBeVisible({ timeout: 30_000 });
  // 中身が「何がどれだけ入っているか」まで書いてある
  // 数字そのものが収録データと合っているかは tests/appDescription.data.test.ts が見る
  await expect(page.getByText(/英単語 [\d,]+語/)).toBeVisible();
  await expect(page.getByRole("heading", { name: /5つの出題形式/ })).toBeVisible();

  // 規約と同じ戻り方。「戻る」で開いたタブ（メニュー）へ帰れて、端末の戻るで開き直せる
  await page.getByRole("button", { name: "戻る", exact: true }).click();
  await expect(page).toHaveURL(/\/menu$/);
  await expect(page.locator("#menu_page")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: /Eigorira（エイゴリラ）とは/ })).toBeVisible();

  // 再読み込みしても説明のまま
  await page.reload();
  await expect(page.getByRole("heading", { name: /Eigorira（エイゴリラ）とは/ })).toBeVisible({ timeout: 30_000 });
});

test("アプリの名前とエイ・ゴリラのしるしはヘッダーに出る", async ({ page }) => {
  // ダッシュボードの帯にも同じ名前を出していたが、帯ごと外したので
  // ここが唯一の出どころになる。名前が消えても誰も気づけない状態にしない
  await page.goto("/");
  await waitForVocabulary(page);

  const nav = page.locator("#navigation_bar");
  await expect(nav).toContainText("Eigorira");
  // 由来のしるしは2つとも出ている（読み上げには渡さない飾り）
  const marks = page.getByTestId("brand_icons_header");
  await expect(marks.locator("svg")).toHaveCount(2);
  await expect(marks).toHaveAttribute("aria-hidden", "true");

  // 古い名前が残っていない
  await expect(page.locator("body")).not.toContainText("英単語 Quest");
});

/**
 * PC（lg 以上）では、ヘッダーと画面下のタブの地を中身の列（カードと同じ幅）にだけ敷き、左右は透かして背景の海を見せる。
 * 画面の幅いっぱいに地を敷いていたときは、左右の何も無い所まで帯がふさいで、海が上下で切られていた。
 * スマホは幅いっぱいのまま（列と画面の幅がほぼ同じで、透かす所が無い）。
 */
test("PC ではヘッダーとタブの地を中身の列にだけ敷き、左右に背景を見せる", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForVocabulary(page);
  const card = (await page.locator("#main_payload .glass-panel").first().boundingBox())!;
  const bg = (sel: string) => page.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
  for (const [outer, inner] of [["#navigation_bar", "#navigation_bar > div"], ["#tab_bar", "#tab_bar_row"]]) {
    expect(await bg(outer), `${outer} の左右が透けていない`).toBe("rgba(0, 0, 0, 0)");
    expect(await bg(inner), `${inner} に地が無い`).not.toBe("rgba(0, 0, 0, 0)");
    const box = (await page.locator(inner).boundingBox())!;
    expect(Math.abs(box.x - card.x), `${inner} の左端がカードとそろっていない`).toBeLessThan(1);
    expect(Math.abs(box.width - card.width), `${inner} の幅がカードとそろっていない`).toBeLessThan(1);
  }
  // 透かした左右は押す操作を奪わず、タブは押せる
  expect(await page.locator("#tab_bar").evaluate(e => getComputedStyle(e).pointerEvents)).toBe("none");
  await goTab(page, "learn");
  await expect(page).toHaveURL(/\/learn$/);
  expect(await page.evaluate(LOW_CONTRAST)).toEqual([]);

  // スマホは幅いっぱいに地を敷く（地の色には200msの遷移が掛かっているので、変わり終わるのを待つ）
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.locator("#tab_bar").boundingBox())!.width).toBe(390);
  await expect.poll(() => bg("#tab_bar")).not.toBe("rgba(0, 0, 0, 0)");
  await expect.poll(() => bg("#navigation_bar")).not.toBe("rgba(0, 0, 0, 0)");
});

test("行き先は画面下のタブにまとめ、出題中は出さない", async ({ page }) => {
  // 以前は入口が5か所（ヘッダーのアイコン・ハンバーガー・ダッシュボードのタブ・
  // 学習メニューの折りたたみ・レベルのカード）に散らばっていた
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await waitForVocabulary(page);

  const header = page.locator("#navigation_bar");
  expect((await header.boundingBox())!.height).toBeLessThan(80);
  // テーマの切り替えは開かずに押せる場所（ヘッダー）にある
  await expect(page.locator("#theme_toggle_btn")).toBeVisible();
  await expect(page.locator("#btn_nav_menu")).toHaveCount(0);

  // タブは画面の下端に貼り付き、親指で押せる
  const bar = page.locator("#tab_bar");
  await expect(bar.locator("button")).toHaveCount(5);
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThanOrEqual(799);
  await expect(page.locator("#tab_today")).toHaveAttribute("aria-current", "page");

  // 最初の1画面に「学習を始める」が見えている
  // （以前は 844px の画面で 810px 付近にあり、ほとんど見えなかった）
  const start = (await page.locator("#btn_junior_word").boundingBox())!;
  expect(start.y + start.height, "開始ボタンが最初の1画面に入っていない").toBeLessThan(box.y);

  // 下の階層は、開いたタブを光らせたまま。戻るとそのタブへ帰る
  await goTab(page, "menu");
  await expect(page).toHaveURL(/\/menu$/);
  await expect(page.getByTestId("menu_points")).toBeVisible();
  await page.locator("#nav_gacha_btn").click();
  await expect(page).toHaveURL(/\/gacha$/);
  await expect(page.locator("#tab_menu")).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "戻る", exact: true }).click();
  await expect(page).toHaveURL(/\/menu$/);

  // 出題中はタブもヘッダーも出さない（視界のすみに行き先や点数が並ぶと気が散る）。
  // 中断は左上の「×」1つにまとめている
  await goTab(page, "today");
  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await expect(page.locator("#tab_bar")).toHaveCount(0);
  await expect(page.locator("#navigation_bar")).toHaveCount(0);
  const quit = page.getByRole("button", { name: "中断して戻る" });
  await expect(quit).toBeVisible();
  const q = (await quit.boundingBox())!;
  expect(q.width, "「×」が指で押せる大きさに無い").toBeGreaterThanOrEqual(44);
  expect(q.y, "「×」が画面の上に無い").toBeLessThan(80);
});

test("合計スコアと連続日数は、どの画面でもヘッダーに出る（出題中を除く）", async ({ page }) => {
  // ダッシュボードの帯に置いていたので、他の画面へ移ると見えなくなり、
  // 同じ画面を下へスクロールしても見えなくなっていた
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await page.evaluate(() => {
    // 連続日数は昨日受け取っていれば続いている（1日以上空いていれば0と出す）
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    localStorage.setItem("quest_stats", JSON.stringify({
      score: 3550, currentStreak: 4, lastLoginDate: yesterday,
      completedQuestions: 0, correctAnswers: 0
    }));
  });
  await page.reload();
  await waitForVocabulary(page);

  const stats = page.getByTestId("header_stats");
  await expect(stats).toContainText("3550");
  await expect(stats).toContainText("4日");
  // 同じ数字がダッシュボードの本文にも並んでいない
  await expect(page.locator("#main_payload")).not.toContainText("3550");

  // 別の画面でも見えたまま
  await page.goto("/dictionary");
  await expect(page.getByTestId("header_stats")).toContainText("3550");
});

test("背景の飾りは出るが、出題中は出さない", async ({ page }) => {
  // 視界のすみで何かが動くと、単語より先にそちらへ目が行く。
  // 飾りは押す操作も奪わない（pointer-events: none）
  await page.goto("/");
  await waitForVocabulary(page);
  const scene = page.locator('[data-testid="background_scene"]');
  await expect(scene).toHaveCount(1);
  expect(await scene.evaluate(e => getComputedStyle(e).pointerEvents)).toBe("none");

  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await expect(scene, "出題中に背景が出ている").toHaveCount(0);

  // 戻れば また出る
  await page.locator("#btn_quit_quiz").click();
  await expect(page.locator('[data-testid="background_scene"]')).toHaveCount(1);
});

test("背景の画像はメニューから選べ、消せば もとの飾りに戻る", async ({ page }) => {
  // 画像は端末の中だけに置く（どこにも送らない）。
  // 選ぶところはファイル選択なので、ここでは保存済みの状態から見る
  const photo = "data:image/svg+xml;base64," + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#c026d3"/></svg>'
  ).toString("base64");

  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "menu");
  await page.locator("#nav_background_btn").click();
  await expect(page.locator("#background_settings_screen")).toBeVisible();
  await expect(page).toHaveURL(/\/background$/);

  // 画像を入れた状態にして、背景が画像に替わることを見る
  await page.evaluate(url => localStorage.setItem("quest_bg_image", url), photo);
  await page.goto("/");
  await waitForVocabulary(page);
  const scene = page.locator('[data-testid="background_scene"]');
  await expect(scene).toHaveAttribute("data-kind", "image");
  // 写真の上には幕をかける。
  // コントラストの実測（LOW_CONTRAST）は背景が画像の要素を測れない
  // （何色の上にあるか決まらないため飛ばす）ので、幕の濃さを直接見る
  const veil = await page.evaluate(() => {
    const el = document.querySelector(".bg-photo-veil");
    if (!el) return null;
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const parts = m[1].split(",").map(v => Number(v.trim()));
    return parts.length > 3 ? parts[3] : 1;
  });
  // 既定は写真が見える濃さにする（濃すぎると、何の画像か分からなくなる）
  expect(veil, "写真の上の幕が無い").not.toBeNull();
  expect(veil, "既定の幕が濃すぎて写真が見えない").toBeLessThanOrEqual(0.45);
  expect(veil, "既定の幕が薄すぎる").toBeGreaterThanOrEqual(0.2);
  // カードの中の文字は、これまでどおり読める
  expect(await page.evaluate(LOW_CONTRAST), "画像の背景で文字が読めない").toEqual([]);

  // 読みにくいときは濃くできる
  await goTab(page, "menu");
  await page.locator("#nav_background_btn").click();
  await page.locator("#btn_veil_strong").click();
  await page.goto("/");
  await waitForVocabulary(page);
  const strong = await page.evaluate(() => {
    const el = document.querySelector(".bg-photo-veil");
    const m = el && getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const parts = m[1].split(",").map(v => Number(v.trim()));
    return parts.length > 3 ? parts[3] : 1;
  });
  expect(strong, "「しっかり」にしても濃くならない").toBeGreaterThanOrEqual(0.55);

  // 消せば もとの飾りに戻る
  await goTab(page, "menu");
  await page.locator("#nav_background_btn").click();
  await page.locator("#btn_clear_background").click();
  await expect(page.locator('[data-testid="background_scene"]')).toHaveAttribute("data-kind", "scene");
  expect(await page.evaluate(() => localStorage.getItem("quest_bg_image"))).toBeNull();
});

test("海の3D背景は既定で出し、「使わない」を選んだ人には何も届けない。出題中は隠す", async ({ page, context }) => {
  // three.js と3Dモデル（約2MB）を読む。既定で使うが、最初の画面が出てから読み込む
  const fetched: string[] = [];
  page.on("response", res => fetched.push(new URL(res.url()).pathname));
  const oceanFilesOf = (list: string[]) => list.filter(p => /\/assets\/(three|OceanBackground|ocean)-[^/]+\.(js|glb)$/.test(p));

  await page.goto("/");
  await waitForVocabulary(page);
  const scene = page.locator(".bg-ocean3d");
  await expect(scene).toHaveCount(1);
  await expect.poll(() => scene.getAttribute("data-kind"), { timeout: 15_000 }).not.toBe("ocean-loading");
  const kind = await scene.getAttribute("data-kind");
  // この端末で GPU を使って描けるか（アプリの canRenderOcean と同じ確かめ方）
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas")
      .getContext("webgl", { failIfMajorPerformanceCaveat: true }) as WebGLRenderingContext | null;
    if (!gl) return false;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  });
  if (gpu) {
    // GPU のある端末では3Dを（WebGL を作れなければ海の色の地を）出す。どちらでも画面は落ちない
    expect(["ocean", "ocean-fallback"]).toContain(kind);
    expect(fetched.some(p => /\/three-[^/]+\.js$/.test(p))).toBe(true);
    if (kind === "ocean") await expect.poll(() => fetched.some(p => /\/assets\/ocean-[^/]+\.glb$/.test(p))).toBe(true);
  } else {
    // GPU の無い端末（CI・仮想マシン）には three.js を届けず、海の色の地のままにする
    expect(kind).toBe("ocean-fallback");
    expect(oceanFilesOf(fetched), "GPU の無い端末に3Dのファイルを届けている").toEqual([]);
    // 海の色の地だけのときは、眺めるものが無いので「海を眺める」を出さない
    await expect(page.locator("#btn_sea_view")).toHaveCount(0);
  }
  expect(await scene.evaluate(e => getComputedStyle(e).pointerEvents), "背景が押す操作を奪っている").toBe("none");
  // 起動しただけでは「選んだ」ことにしない
  expect(await page.evaluate(() => localStorage.getItem("quest_bg_ocean_choice"))).toBeNull();

  // 出題中は隠す（作り直さないよう、外さずに止めて隠す）
  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await expect(page.locator('[data-testid="background_scene"]'), "出題中に背景が出ている").toHaveCount(0);
  expect(await scene.evaluate(e => getComputedStyle(e).visibility)).toBe("hidden");
  await page.locator("#btn_quit_quiz").click();
  await expect(page.locator('[data-testid="background_scene"]')).toHaveCount(1);

  // 「使わない」を選ぶと、いつもの飾りに戻り、次に開いたときは何も読み込まない
  await goTab(page, "menu");
  await page.locator("#nav_background_btn").click();
  await page.locator("#btn_ocean_off").click();
  await expect(scene).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("quest_bg_ocean_choice"))).toBe("off");

  const fresh = await context.newPage();
  const fetched2: string[] = [];
  fresh.on("response", res => fetched2.push(new URL(res.url()).pathname));
  await fresh.goto("/");
  await waitForVocabulary(fresh);
  await fresh.waitForTimeout(3000);
  expect(oceanFilesOf(fetched2), "「使わない」を選んだのに海の3D背景を読み込んでいる").toEqual([]);
  await expect(fresh.locator(".bg-ocean3d")).toHaveCount(0);
});

/**
 * 海の深さ（段階③。src/ocean/depth.ts）。覚えた語数で潜れる深さが増える。
 * CI には GPU が無いので海は「海の色の地」になるが、地もいまの深さの色にするので、深さはそこで分かる。
 * 潜った記録・選んだ深さが再読み込みで残ること、知らせが1度だけ出ることは、本物のブラウザで通しで見る。
 */
test("海の深さ：覚えた語数で潜り、記録の画面に出て、背景の設定で浅い方も選べる", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const srs: Record<string, unknown> = {};
    for (let i = 1; i <= 30; i++) srs["j" + i] = { box: 2, dueDate: "2099-01-01", lastReview: "2026-01-01", reps: 2, lapses: 0 };
    localStorage.setItem("quest_srs", JSON.stringify(srs));
  });
  await page.reload();
  await waitForVocabulary(page);
  // 30語でサンゴ礁（8m）。はじめて数えたときに知らせる
  const scene = page.locator(".bg-ocean3d");
  await expect(scene).toHaveAttribute("data-depth", "8");
  await expect(page.locator("#notice_host")).toContainText("水深8mの「サンゴ礁」");
  expect(await page.evaluate(() => localStorage.getItem("quest_ocean_reached"))).toBe("reef");

  await goTab(page, "records");
  const card = page.locator("#ocean_depth_section");
  await expect(card).toContainText("水深 8m");
  await expect(card).toContainText("あと120語");
  await page.locator("#btn_choose_ocean_depth").click();

  await expect(page.locator("#btn_depth_slope")).toBeDisabled();
  await page.locator("#btn_depth_shallows").click();
  await expect(scene).toHaveAttribute("data-depth", "3");
  // 地の色もその深さの色（浅瀬の上の色 #70cedc）
  expect(await scene.evaluate(el => getComputedStyle(el).backgroundImage)).toContain("rgb(112, 206, 220)");

  // 選んだ深さと潜った記録は残り、同じ知らせは繰り返さない
  await page.goto("/");
  await waitForVocabulary(page);
  await expect(scene).toHaveAttribute("data-depth", "3");
  await page.waitForTimeout(500);
  await expect(page.locator("#notice_host")).not.toContainText("水深");
});

/**
 * 海を眺める。画面の文字を隠して、海だけを見せる（App の seaView）。
 *
 * カードは読みやすさのために不透明なので、生き物がカードの裏を泳いでいるあいだは見えない。
 * CI には GPU が無く、ふだんはこのボタン自体が出ないので、ここだけ「描ける端末」として扱う
 * （描くのは CPU なので重いが、このテストの数秒だけ）。
 * 隠したものが押せたり Tab で選べたりしないこと、戻ると元の場所へ帰ることは、本物のブラウザでしか分からない。
 */
test("海を眺める：画面の文字を隠して海だけを見せ、どこかを押すと戻る", async ({ page }) => {
  await page.addInitScript(() => {
    // 「CPU で肩代わりするなら作らない」の指定を外し、描き手の名前を GPU のものにする
    type Canvas = { getContext: (this: HTMLCanvasElement, type: string, opts?: Record<string, unknown>) => unknown };
    const canvas = HTMLCanvasElement.prototype as unknown as Canvas;
    const getContext = canvas.getContext;
    canvas.getContext = function (type, opts) {
      const rest = opts && typeof opts === "object" ? { ...opts } : opts;
      if (rest) delete rest.failIfMajorPerformanceCaveat;
      return getContext.call(this, type, rest);
    };
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      type Gl = { getParameter: (this: WebGLRenderingContext, p: number) => unknown };
      const proto = C.prototype as unknown as Gl;
      const getParameter = proto.getParameter;
      proto.getParameter = function (p) {
        return p === 0x9246 ? "ANGLE (e2e)" : getParameter.call(this, p);
      };
    }
  });
  await page.goto("/");
  await waitForVocabulary(page);
  await expect(page.locator(".bg-ocean3d")).toHaveAttribute("data-kind", "ocean", { timeout: 20_000 });

  await page.locator("#btn_sea_view").click();
  for (const id of ["navigation_bar", "main_payload", "tab_bar"]) {
    await expect.poll(() => page.locator(`#${id}`).evaluate(e => getComputedStyle(e).opacity), `${id} が見えたまま`).toBe("0");
  }
  // 隠すだけで外さない（「今日」の画面はそのまま残っている）
  await expect(page.locator("#btn_junior_word")).toHaveCount(1);
  // 隠したボタンを押してしまわない。画面のどこを押しても戻り口に当たる
  for (const [x, y] of [[0.5, 0.5], [0.5, 0.05], [0.5, 0.97], [0.05, 0.5]]) {
    const hit = await page.evaluate(([fx, fy]) => {
      const el = document.elementFromPoint(innerWidth * fx, innerHeight * fy);
      return !!el?.closest("#btn_sea_view_exit");
    }, [x, y]);
    expect(hit, `(${x}, ${y}) を押すと隠したものに当たる`).toBe(true);
  }
  // Tab で隠したボタンに入らない
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("#navigation_bar, #main_payload, #tab_bar"))).toBe(false);

  await page.mouse.click(120, 300);
  await expect(page.locator("#btn_sea_view_exit")).toHaveCount(0);
  await expect.poll(() => page.locator("#main_payload").evaluate(e => getComputedStyle(e).opacity)).toBe("1");
  await expect(page.locator("#btn_sea_view")).toBeFocused();

  // Esc でも戻る
  await page.locator("#btn_sea_view").click();
  await expect(page.locator("#btn_sea_view_exit")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#btn_sea_view_exit")).toHaveCount(0);

  // 出題中はヘッダーごと出さない
  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await expect(page.locator("#btn_sea_view")).toHaveCount(0);
});

test("知らないパスでも白い画面にならない", async ({ page }) => {
  await page.goto("/no-such-page");
  await expect(page.locator("#btn_junior_reverse")).toBeVisible({ timeout: 30_000 });
});

test("5つの形式がどれも同じ手順で始まる", async ({ page }) => {
  // 一問一答だけ問題数のモーダルを挟んでいた
  await page.goto("/");
  await waitForVocabulary(page);
  await page.locator("#btn_question_count_50").click();
  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await expect(page.getByText("1 / 50")).toBeVisible();
});

test("類義語クイズと語義分別クイズを、答えて解説を読んで次へ進める", async ({ page }) => {
  // どちらも答えたあと自動では進まない（解説を読むこと自体が学習なので）
  await page.goto("/");
  await waitForVocabulary(page);

  await page.locator("#btn_junior_synonym").click();
  await expect(page).toHaveURL(/\/quiz\/synonym$/);
  await expect(page.locator("#synonym_prompt_word")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#quiz_options_container button")).toHaveCount(4);
  await page.locator("#quiz_options_container button").first().click();
  await expect(page.locator('[role="status"]')).toContainText(/正解|不正解/);
  await expect(page.locator("#choice_quiz_feedback")).toContainText("＝");
  await page.locator("#btn_next_question").click();
  await expect(page.getByText("2 / 10")).toBeVisible();

  await page.locator("#btn_quit_quiz").click();
  await waitForVocabulary(page);
  await page.locator("#btn_junior_sense").click();
  await expect(page).toHaveURL(/\/quiz\/sense$/);
  const sentence = page.locator("#sense_prompt_sentence");
  await expect(sentence).toBeVisible({ timeout: 30_000 });
  // 例文の中の対象の語が強調されている
  await expect(sentence.locator("mark")).toHaveCount(1);
  await page.locator("#quiz_options_container button").first().click();
  await expect(page.locator('[role="status"]')).toContainText(/正解|不正解/);
  await expect(page.locator("#choice_quiz_feedback")).toContainText("ほかの意味");
});

test("四択で間違えたら、選択肢を見せたまま正解を出し、押すまで次へ進まない", async ({ page }) => {
  // 以前はカード全体を大きな×でぼかして覆い、6秒で勝手に次の問題へ進んでいた
  await page.goto("/");
  await waitForVocabulary(page);
  await page.locator("#btn_junior_word").click();
  await expect(page.getByText("1 / 10")).toBeVisible();

  // 正解の訳は見出しの語から引けないので、間違えるまで選び直す（正解なら自動で次へ進む）
  const status = page.locator('[role="status"]');
  for (let i = 0; i < 10; i++) {
    await page.locator("#quiz_options_container button").first().click();
    await expect(status).toBeVisible();
    if ((await status.textContent())?.includes("不正解")) break;
    await expect(page.locator("#quiz_options_container button").first()).toBeEnabled();
  }
  await expect(status).toContainText("不正解です。正解は");
  // 選択肢は覆われずに見えていて、正解に印が付いている
  await expect(page.locator("#quiz_options_container button.border-emerald-600")).toBeVisible();
  const progress = page.getByText(/^\d+ \/ 10$/);
  const at = await progress.textContent();
  await page.waitForTimeout(7_000);
  await expect(progress).toHaveText(at || "");
  // 「次の問題へ」は指で押せる大きさ
  const box = await page.locator("#btn_next_question").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.locator("#btn_next_question").click();
  await expect(page.locator("#quiz_options_container button").first()).toBeEnabled();
});

test("クイズを中断したり終えたりすると、始めた画面へ戻る", async ({ page }) => {
  // 以前はどこから始めても「今日」へ戻していた
  await page.goto("/");
  await waitForVocabulary(page);
  await goTab(page, "learn");
  await page.locator("#btn_learn_spelling").click();
  await page.locator("#btn_quit_spelling").click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.locator("#learn_page")).toBeVisible();

  await goTab(page, "today");
  await page.locator("#btn_junior_word").click();
  await page.locator("#btn_quit_quiz").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#btn_junior_reverse")).toBeVisible();
});

// 意味の欄は本文の後ろに並ぶため、押しても画面の外で開くだけだった。
// カードを透かすと（backdrop-filter）、position: fixed の欄の基準が画面ではなくカードになり、
// 欄がカードの下端（画面のはるか下）に付いて、同じように見えなくなる。透明度ごとに確かめる
for (const glass of ["0", "18", "100"]) {
  test(`長文の重要語を押すと、スマホでもその場で意味が出る（透明度 ${glass}%）`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(g => localStorage.setItem("quest_glass", g), glass);
    await page.goto("/reading");
    await page.getByText("The Secret of the Old Library").first().click();
    await page.locator("#passage_text_container button", { hasText: "library" }).first().click();
    const sheet = page.locator('[data-testid="reading_selected_word"]');
    await expect(sheet).toBeInViewport();
    // 画面下（タブの上）に重なっている
    const box = (await sheet.boundingBox())!;
    const tab = (await page.locator("#tab_bar").boundingBox())!;
    expect(box.y + box.height, "意味の欄が画面の下に出ていない").toBeLessThanOrEqual(tab.y + 1);
    expect(box.y + box.height).toBeGreaterThan(tab.y - 40);
    await expect(sheet).toContainText("図書館");
    await page.locator("#btn_close_reading_word").click();
    await expect(sheet).toHaveCount(0);
  });
}

/**
 * ログインボーナスを受け取ったときの知らせ。
 *
 * 以前はブラウザの確認窓（alert）で、「OK」を押すまで画面全体が止まり、文面には絵文字が混ざっていた。
 * いまは画面の中（タブの上）に重ねて出し、少しすると消える（src/notice.ts・NoticeHost）。
 */
test("ログインボーナスを受け取ると、確認窓ではなく画面の中に知らせが出る", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialogs: string[] = [];
  page.on("dialog", d => { dialogs.push(d.message()); void d.dismiss(); });
  await page.goto("/records");
  await expect(page.locator("#vocabulary_loading_screen")).toHaveCount(0, { timeout: 30_000 });
  await page.locator('[id^="btn_claim_bonus_day_"]').first().click();

  const notice = page.getByTestId("notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("1日目：+100 P を受け取りました");
  expect(dialogs, "ブラウザの確認窓が出ている").toEqual([]);
  // タブの上に出て、タブを隠さない
  const box = (await notice.boundingBox())!;
  const tab = (await page.locator("#tab_bar").boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tab.y);
  // 読み上げにも伝わる（出題画面の正誤の role="status" と並ばないよう、status にはしない）
  await expect(page.locator("#notice_host")).toHaveAttribute("aria-live", "polite");
  expect(await page.evaluate(LOW_CONTRAST)).toEqual([]);

  await page.getByRole("button", { name: "知らせを閉じる" }).click();
  await expect(notice).toHaveCount(0);
});

test("メニューのポイントは、ガチャで使える額と一致する", async ({ page }) => {
  // stats.score は「これまでに稼いだ合計」で、ガチャを引いても減らない。
  // ヘッダーがその合計を「P」として出していたため、ガチャ画面には
  // 「3,000 P」（ヘッダー）と「使えるポイント 2,550P」が同時に並んでいた。
  // 使い切りかけている人には、3,000P と表示されたまま「足りません」と断られる。
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("quest_stats", JSON.stringify({
      score: 3000, currentStreak: 0, lastLoginDate: null,
      completedQuestions: 0, correctAnswers: 0
    }));
    localStorage.setItem("quest_gacha_spent", "450");
  });
  await page.reload();
  await waitForVocabulary(page);

  await goTab(page, "menu");
  const points = page.getByTestId("menu_points");
  await expect(points).toContainText("2550");
  await expect(points).not.toContainText("3000");

  // ガチャ画面の「使えるポイント」と同じ数字であること
  await page.locator("#nav_gacha_btn").click();
  await expect(page.locator("#gacha_shop_root")).toContainText("使えるポイント 2550P");
  await goTab(page, "menu");
  await expect(page.getByTestId("menu_points")).toContainText("2550");

  // 稼いだ合計は消さない。ヘッダーの合計スコアが受け持つ
  await page.goto("/");
  await waitForVocabulary(page);
  await expect(page.getByTestId("header_stats")).toContainText("3000");
});

test("どの幅でも、見出しはその選択肢のすぐ上にあり、選択肢は1行に並ぶ", async ({ page }) => {
  // 「レベル」と「1回の問題数」を1つの flex に平らに並べていた時期は、
  // 幅によっては「1回の問題数」だけがレベルの行の末尾に残り、
  // 選択肢（10問・50問・100問）が次の行に落ちていた。
  // いまはそれぞれ見出しの下に置く。折り返しは実際に並べないと分からないので、ここで測る。
  for (const width of [360, 390, 500, 640, 768, 900, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await waitForVocabulary(page);

    const m = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const level = document.querySelector('[data-testid="level_picker"]')!;
      const count = document.querySelector('[data-testid="count_picker"]')!;
      return {
        levelLabel: box(level.querySelector("label")!).bottom,
        levelSelect: box(level.querySelector("select")!).top,
        countLabel: box(count.querySelector("span")!).bottom,
        countButtons: [...count.querySelectorAll("button")].map(b => Math.round(box(b).top)),
        levelBottom: box(level).bottom,
        countTop: box(count).top
      };
    });

    expect(m.levelLabel, `${width}px: 「学習レベル」が選択欄の上にない`).toBeLessThanOrEqual(m.levelSelect + 1);
    expect(m.countLabel, `${width}px: 「1回の問題数」が選択肢の上にない`).toBeLessThanOrEqual(Math.min(...m.countButtons) + 1);
    expect(new Set(m.countButtons).size, `${width}px: 問題数の選択肢が折り返している`).toBe(1);
    // 2つの欄は混ざらない（問題数の欄はレベルの欄の下から始まる）
    expect(m.countTop, `${width}px: 2つの欄が重なっている`).toBeGreaterThanOrEqual(m.levelBottom);
  }
});

test("狭い画面でも横にはみ出さない", async ({ page }) => {
  // タップ領域を広げたときに whitespace-nowrap を付けて、
  // 360〜390px で3〜18px はみ出していた（測り直していなかった）。
  // 横スクロールが出ると、読むたびに指で戻すことになる
  for (const width of [360, 375, 390, 414]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await waitForVocabulary(page);
    const size = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth
    }));
    expect(size.doc, `${width}px`).toBeLessThanOrEqual(size.win + 1);
  }
});

test("「調べる」は辞書、「教材」から活用表・文法ガイドへ移れる", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);

  await goTab(page, "search");
  await expect(page).toHaveURL(/\/dictionary$/);
  await expect(page.locator("#dictionary_words_container")).toBeVisible();
  // 一覧は最初の1画面から見える（並び順・絞り込みは畳んである）
  const list = (await page.locator("#dictionary_words_container").boundingBox())!;
  expect(list.y).toBeLessThan(page.viewportSize()!.height);
  // 1語を1枚のカードにしていたときは1語あたり約115pxあり、1画面に5語ほどしか入らなかった
  const row = (await page.locator("#dictionary_words_container > [role=button]").first().boundingBox())!;
  expect(row.height, "辞書の1行が高すぎる").toBeLessThan(80);

  await goTab(page, "learn");
  await page.locator("#learn_open_verb_forms").click();
  await expect(page).toHaveURL(/\/verb-forms$/);
  await expect(page.locator("#verb_forms_screen")).toBeVisible();
  await expect(page.locator("#tab_learn")).toHaveAttribute("aria-current", "page");
});

/** 文字と背景の明暗差（WCAG のコントラスト比）。半透明の背景は下の色と重ねてから測る */
const CONTRAST = (selector: string) => {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const ctx = cv.getContext("2d")!;
  const toRGBA = (c: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (fg: number[], bg: number[]) =>
    [0, 1, 2].map(i => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3])));
  const stack = (e: Element) => {
    const layers: number[][] = [];
    let x: Element | null = e;
    while (x) {
      const v = toRGBA(getComputedStyle(x).backgroundColor);
      if (v[3] > 0) layers.push(v);
      x = x.parentElement;
    }
    let base = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], [...base, 1]);
    return base;
  };
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  // 測る相手は呼び出し側が指定する。
  // 以前は「英字だけで 18px 以上の span のうち最初のもの」を拾っていたが、
  // これはページ上に他の英字の見出しが無いことに頼っていた。
  // アプリ名を Eigorira にした途端、ヘッダーのロゴ（グラデーション文字なので
  // color は透明）を拾って 1.18 で落ちた。
  const el = document.querySelector(selector);
  if (!el) return null;
  const fg = toRGBA(getComputedStyle(el).color);
  const bg = stack(el);
  const l1 = lum([fg[0], fg[1], fg[2]]), l2 = lum(bg);
  return {
    text: (el.textContent || "").trim(),
    ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  };
};

test("不正解のときの正しい綴りが、明暗どちらのテーマでも読める", async ({ page }) => {
  // 暗いテーマでは色の変数そのものが置き換わる（--color-white は紺になる）。
  // そのため誤答カードは明るい背景のまま、中の文字だけ明るくなり、
  // 「正しい綴り」が明るい背景に明るい文字で載って読めなくなっていた（実測 1.05）
  for (const theme of ["light", "dark"]) {
    await page.goto("/");
    await page.evaluate(t => localStorage.setItem("quest_theme", t), theme);
    await page.reload();
    await waitForVocabulary(page);

    await page.locator("#btn_junior_spelling").click();
    const input = page.locator('input[type="text"]').first();
    await input.fill("zzzzz");
    await input.press("Enter");
    await expect(page.getByText("おしい！正しい綴りはこちら")).toBeVisible();

    const measured = await page.evaluate(CONTRAST, "#spelling_correct_answer");
    expect(measured, theme).not.toBeNull();
    // 大きな文字の基準は 3.0。ここは答えそのものなので余裕を持って確かめる
    expect(measured!.ratio, `${theme} / ${measured!.text}`).toBeGreaterThanOrEqual(4.5);
  }
});

/**
 * 画面に出ている文字を全部たどって、基準（WCAG AA）に届かないものを挙げる。
 *
 * 1か所ずつ測っていると、直した色の隣で新しく壊れたものに気づけない。
 * 実際、暗いテーマ用に文字を明るくしたとき、対になる背景を明るいまま
 * 残してしまい、明るい地に明るい文字という逆向きの不具合を作っている。
 *
 * - 半透明の背景は親までさかのぼって重ねてから測る
 * - グラデーションの上は1色に決まらないので測らない
 * - aria-hidden の飾り（区切りの「|」など）は読ませる文字ではないので外す
 */
const LOW_CONTRAST = () => {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const ctx = cv.getContext("2d")!;
  const toRGBA = (c: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (fg: number[], bg: number[]) =>
    [0, 1, 2].map(i => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3])));
  const skip = (e: Element) => {
    for (let x: Element | null = e; x; x = x.parentElement) {
      if (x.getAttribute("aria-hidden") === "true") return true;
    }
    // グラデーションの上は1色に決まらないので測らない。
    // ただし「グラデーションのカードの上に置いた、自前の背景を持つボタン」は
    // 色が決まるので測る。ここを「先祖にグラデーションがあれば除外」と
    // 書いていたため、バナーの白いボタンが検査から漏れ、
    // 暗いテーマで紺地に紺の文字（実測 1.2）になっていたのを見逃した
    for (let x: Element | null = e; x; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.backgroundImage !== "none") return true;
      // 不透明な背景に行き当たったら、そこで色は決まる
      if (toRGBA(s.backgroundColor)[3] >= 1) return false;
    }
    return false;
  };
  const stack = (e: Element) => {
    const layers: number[][] = [];
    let x: Element | null = e;
    while (x) {
      const v = toRGBA(getComputedStyle(x).backgroundColor);
      if (v[3] > 0) layers.push(v);
      x = x.parentElement;
    }
    let base = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], [...base, 1]);
    return base;
  };
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bad: string[] = [];
  for (const e of document.querySelectorAll("*")) {
    if (e.children.length) continue;
    const t = (e.textContent || "").trim();
    if (!t) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 4 || r.height < 6) continue;
    const s = getComputedStyle(e);
    if (s.visibility === "hidden" || s.opacity === "0" || skip(e)) continue;
    const fg = toRGBA(s.color);
    if (fg[3] === 0) continue;
    const size = parseFloat(s.fontSize), weight = Number(s.fontWeight) || 400;
    // 大きな文字（24px以上、または太字18.66px以上）だけ基準がゆるい
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const l1 = lum([fg[0], fg[1], fg[2]]), l2 = lum(stack(e));
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    if (ratio >= need) continue;
    bad.push(`${ratio.toFixed(2)}（要 ${need}） ${size}px「${t.slice(0, 20)}」`);
  }
  return [...new Set(bad)];
};

test("どの画面も、明暗どちらのテーマでも文字が読める", async ({ page }) => {
  test.slow();
  for (const theme of ["light", "dark"]) {
    await page.goto("/");
    await page.evaluate(t => localStorage.setItem("quest_theme", t), theme);

    for (const [name, path, anchor] of [
      ["今日", "/", "#btn_junior_reverse"],
      ["教材", "/learn", "#learn_page"],
      ["記録", "/records", "#records_page"],
      ["メニュー", "/menu", "#menu_page"],
      ["辞書", "/dictionary", "#dictionary_words_container"],
      ["文法ガイド", "/grammar", "#grammar_screen"],
      ["長文一覧", "/reading", "#passages_grid_container"],
      ["活用表", "/verb-forms", "#verb_forms_screen"],
      // 以下は測っていなかった画面。地に色を付けたあと、
      // 白いカードの上ではなく地の上に置かれた文字が基準を割ることがある
      ["つながりマップ", "/map", "#map_puzzle_screen_wrapper"],
      ["英語日記", "/diary", "#ai_diary_view"],
      ["ガチャ", "/gacha", "#gacha_shop_root"],
      ["背景の画像", "/background", "#background_settings_screen"],
      ["データ", "/settings", "#data_backup_root"],
      // 海の図鑑。まだ出会っていない生き物（薄い絵と伏せた名前）と、1種ずつの説明
      ["海の図鑑", "/ocean-guide", "#ocean_guide_screen"],
      ["海の図鑑の説明", "/ocean-guide/sea-turtle", "#ocean_guide_detail"]
    ]) {
      await page.goto(path);
      await expect(page.locator("#vocabulary_loading_screen")).toHaveCount(0, { timeout: 30_000 });
      await expect(page.locator(anchor)).toBeVisible();
      expect(await page.evaluate(LOW_CONTRAST), `${theme} / ${name}`).toEqual([]);
    }

    // 復習と苦手な単語が来ている日の「今日」。いちばん上に復習の欄が出て、
    // 開始ボタンは枠だけになる（どちらもふだんの測定では出ていない形）
    await page.goto("/");
    await page.evaluate(() => {
      const srs: Record<string, unknown> = {};
      for (let i = 1; i <= 5; i++) srs["j" + i] = { box: 1, dueDate: "2020-01-01", lastReview: "2019-12-31", reps: 1, lapses: 0 };
      localStorage.setItem("quest_srs", JSON.stringify(srs));
      localStorage.setItem("quest_wrong_words", JSON.stringify(["j6", "j7"]));
    });
    await page.reload();
    await waitForVocabulary(page);
    await expect(page.locator("#today_review_card")).toBeVisible();
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 今日（復習あり）`).toEqual([]);
    await page.evaluate(() => {
      localStorage.removeItem("quest_srs");
      localStorage.removeItem("quest_wrong_words");
    });

    // 出題中と、答え合わせの直後
    await page.goto("/");
    await waitForVocabulary(page);
    await page.locator("#btn_junior_word").click();
    await expect(page.locator("#quiz_options_container")).toBeVisible();
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 出題中`).toEqual([]);
    await page.locator("#quiz_options_container button").last().click();
    await page.waitForTimeout(500);
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 答え合わせ`).toEqual([]);

    // 結果画面（振り返りの一覧はページにそのまま並ぶ）
    await finishQuiz(page);
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 結果`).toEqual([]);

    // 例文穴埋めの答え合わせ（穴に正解が入り、和訳が出る）
    await page.goto("/");
    await waitForVocabulary(page);
    await page.locator("#btn_junior_sentence").click();
    await page.locator("#sentence_quiz_options_grid button").last().click();
    await page.waitForTimeout(500);
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 例文穴埋め 答え合わせ`).toEqual([]);

    // 長文で重要語を押したとき（狭い画面では画面下に重ねて出す）
    await page.goto("/reading");
    await page.getByText("The Secret of the Old Library").first().click();
    await page.locator("#passage_text_container button").first().click();
    await expect(page.locator('[data-testid="reading_selected_word"]')).toBeVisible();
    // 選んだ語の地は遷移で塗られるので、塗り終わってから測る
    await page.waitForTimeout(500);
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 長文 単語`).toEqual([]);

    // 苦手な単語の一覧
    await page.evaluate(() => localStorage.setItem("quest_wrong_words", JSON.stringify(["j1", "j2"])));
    await page.goto("/review");
    await expect(page.locator("#wrong_words_loop")).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(LOW_CONTRAST), `${theme} / 苦手な単語`).toEqual([]);
    await page.evaluate(() => localStorage.removeItem("quest_wrong_words"));

    // 類義語・語義分別は、答えたあとに解説の欄が出る
    for (const [name, button, anchor] of [
      ["類義語", "#btn_junior_synonym", "#synonym_prompt_word"],
      ["語義分別", "#btn_junior_sense", "#sense_prompt_sentence"]
    ]) {
      await page.goto("/");
      await waitForVocabulary(page);
      await page.locator(button).click();
      await expect(page.locator(anchor)).toBeVisible({ timeout: 30_000 });
      expect(await page.evaluate(LOW_CONTRAST), `${theme} / ${name} 出題中`).toEqual([]);
      await page.locator("#quiz_options_container button").last().click();
      await expect(page.locator("#choice_quiz_feedback")).toBeVisible();
      await page.waitForTimeout(500);
      expect(await page.evaluate(LOW_CONTRAST), `${theme} / ${name} 解説`).toEqual([]);
    }
  }
});

/**
 * 単語データ（3.1MB の別チャンク）が取りに行けなかったときの待機画面。
 *
 * 以前は読み込みの失敗を誰も受け取らず、「読み込んでいます…」のまま
 * 何も起きなかった。ここでは実際にチャンクの取得を落として、
 *   - 理由と押し直しが出ること
 *   - 押すと取りに行き直して先へ進めること
 *   - その画面の文字が明暗どちらのテーマでも読めること
 * を本物のブラウザで確かめる。
 */
test.describe("単語データを取りに行けなかったとき", () => {
  // サービスワーカーが控えから返すと、わざと落とす仕掛けが素通りしてしまう
  // （実測でも、控えが効いた回だけ失敗の画面が出なかった）
  test.use({ serviceWorkers: "block" });

  for (const theme of ["light", "dark"] as const) {
    test(`理由が出て読み直せる（${theme}）`, async ({ page }) => {
      // 待機画面は localStorage を読む前に描かれるので、OSの設定でテーマを決める
      await page.emulateMedia({ colorScheme: theme });

      // 1回目だけ落とす（押し直しで読めるようにする）
      let attempts = 0;
      await page.route("**/assets/vocabulary-*.js", route => {
        attempts++;
        return attempts === 1 ? route.abort("failed") : route.continue();
      });

      await page.goto("/");
      await expect(page.locator("#vocabulary_load_error")).toBeVisible();
      await expect(page.locator("#btn_retry_vocabulary")).toBeVisible();
      expect(await page.evaluate(LOW_CONTRAST), `${theme} / 読み込み失敗`).toEqual([]);

      // 押し直すと取りに行き直して、先へ進める。
      // 取得に失敗した動的 import はブラウザの module map に「失敗」として残るため、
      // 同じ画面のまま import() を呼び直しても通信が発生しない
      // （実測で1回も出なかった）。押し直しは画面ごと開き直す作りにしてある
      await page.locator("#btn_retry_vocabulary").click();
      await waitForVocabulary(page);
      expect(attempts, "押し直しで取りに行っていない").toBeGreaterThan(1);
    });
  }
});

/**
 * カードとボタンの透明感（ガラス）。
 *
 * 面を半透明にすると、その上の文字は**背景しだいで**読めなくなる。
 * 背景は利用者が選んだ写真にもなるので、何色が来るかは分からない。
 * そこで飾りを外し、ガラスの下に**最悪の色（黒と白）**を敷いて、
 * 明暗どちらのテーマでも、どの段階でも基準（WCAG AA）を満たすことを見る。
 *
 * ふだんの検査（LOW_CONTRAST）はこの状況を測れない。
 * 背景は `position: fixed` の別レイヤーで、文字の祖先ではないため、
 * 半透明のカードを重ねても「地は不透明な地の色」として計算されてしまう。
 *
 * 透明度は 0〜100% のつまみで選ぶ。読みやすさを保証するのは 18%（GLASS_SAFE_MAX）までで、
 * ここではその上限と、途中の値（10%）を測る。地はどれも透明度に対して単調に薄くなるので、
 * 上限で読めれば、それより地の濃い値でも読める。
 *
 * 18%より上（`clear`）は**ここでは測らない**。背後の色がそのまま文字の地に混ざり、
 * どんな色が来るかは決められない。100%（地を置かない）では、実測で明るい写真の上 1.73、
 * 暗い写真の上 1.14 まで落ちる。保証できないことを承知で選ぶ範囲なので、
 * 画面に注意書きを出したうえで「地を置いていないこと・縁取りが付いていること」を別に確かめる。
 */
/** 透けるカードのある画面（出題中を除く）。「今日」は上の段で、復習の有無も含めて測る */
const GLASS_SCREENS = [
  "/dictionary", "/learn", "/records", "/menu", "/review", "/grammar", "/grammar/g_be_verb",
  "/reading", "/reading/p1", "/map", "/diary", "/verb-forms", "/settings", "/gacha",
  "/background", "/about", "/privacy", "/terms", "/ocean-guide", "/ocean-guide/sea-turtle"
];

test.describe("ガラスの下に最悪の色を敷いても読める", () => {
  test.use({ serviceWorkers: "block" });

  for (const theme of ["light", "dark"] as const) {
    for (const glass of ["0", "10", "18"] as const) {
      // 復習がある日は「今日の復習」のカード（これもガラス）と、その塗りつぶしボタンが出る
      for (const due of [false, true]) {
        test(`${theme} / ${glass}%${due ? " / 復習あり" : ""}`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: theme });
          await page.addInitScript(([g, d]) => {
            localStorage.setItem("quest_glass", g as string);
            if (!d) return;
            const srs: Record<string, unknown> = {};
            for (let i = 1; i <= 5; i++) srs["j" + i] = { box: 1, dueDate: "2020-01-01", lastReview: "2019-12-31", reps: 1, lapses: 0 };
            localStorage.setItem("quest_srs", JSON.stringify(srs));
            localStorage.setItem("quest_wrong_words", JSON.stringify(["j6", "j7"]));
          }, [glass, due] as const);
          await page.goto("/");
          await waitForVocabulary(page);
          if (due) await expect(page.locator("#today_review_card")).toBeVisible();

          for (const [name, color] of [["黒", "#000000"], ["白", "#ffffff"]]) {
            await page.evaluate(c => {
              // 飾りの絵は色が1つに決まらないので外し、地を最悪の色で塗る。
              // インラインの !important で置く（後から足したスタイルシートでは
              // 地の色に効いている規則を越えられないことがある）
              for (const el of [document.documentElement, document.body,
                                document.getElementById("app_root_container")]) {
                if (el) el.style.setProperty("background-color", c, "important");
              }
              const scene = document.querySelector(".bg-scene");
              if (scene) (scene as HTMLElement).style.setProperty("display", "none", "important");
            }, color);
            // 地の色には200msの遷移が掛かっている。待たずに測ると、
            // まだ元の色のままの値で「基準を満たす」と出てしまう（実測で空振りした）
            await page.waitForTimeout(500);
            expect(await page.evaluate(LOW_CONTRAST), `${theme} / ${glass}%${due ? " / 復習あり" : ""} / 下地=${name}`).toEqual([]);
          }
        });
      }
    }

    // 「今日」以外の画面のカードも透ける（出題中の画面は背景を出さないので対象外）。
    // 地はどれも透明度に対して単調に薄くなるので、保証の上限（18%）だけで測る
    test(`${theme} / 18% / ほかの画面`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(() => {
        localStorage.setItem("quest_glass", "18");
        localStorage.setItem("quest_wrong_words", JSON.stringify(["j1", "j2", "j3"]));
      });
      const problems: string[] = [];
      for (const path of GLASS_SCREENS) {
        await page.goto(path);
        await expect(page.locator("#vocabulary_loading_screen")).toHaveCount(0, { timeout: 30_000 });
        await expect(page.locator("#main_payload .glass-panel").first(), `${path} に透かすカードが無い`).toBeVisible({ timeout: 15_000 });
        // 透けるカードの中にもう1枚透けるカードを重ねない（地が二重に薄まり、ぼかしも二重に掛かる）
        expect(await page.locator(".glass-panel .glass-panel").count(), `${path} で透けるカードが入れ子になっている`).toBe(0);
        // ぼかし（backdrop-filter）を掛けたカードの中に position: fixed を置かない。
        // fixed の基準が画面ではなくカードになり、画面の外へ出る（長文の「選んだ単語」の欄で起きた。glass-flat で避ける）
        expect(await page.evaluate(() => [...document.querySelectorAll(".glass-panel *")].filter(e =>
          getComputedStyle(e).position === "fixed" &&
          getComputedStyle(e.closest(".glass-panel")!).backdropFilter !== "none").length), `${path}`).toBe(0);
        for (const [name, color] of [["黒", "#000000"], ["白", "#ffffff"]]) {
          await page.evaluate(c => {
            for (const el of [document.documentElement, document.body, document.getElementById("app_root_container")]) {
              if (el) el.style.setProperty("background-color", c, "important");
            }
            const scene = document.querySelector(".bg-scene");
            if (scene) (scene as HTMLElement).style.setProperty("display", "none", "important");
          }, color);
          await page.waitForTimeout(500);
          for (const p of await page.evaluate(LOW_CONTRAST)) problems.push(`${path} / 下地=${name} / ${p}`);
        }
      }
      expect(problems, `${theme} / 18%`).toEqual([]);
    });
  }
});

/**
 * 「透明」は保証の外にある段階。
 *
 * 地を置かない代わりに、文字に縁取りを付けて輪郭を残し、背後を少しだけぼかしている。
 * 縁取りが黙って外れると、写真によっては文字が完全に消える。
 * 逆に、ぼかしを強めたり中の部品を不透明に戻したりすると、「透明」を選んでも
 * 裏を泳ぐ海の生き物が見えなくなる（以前は24pxで、形の無いしみになっていた）。
 * コントラストの数値では捉えられないので、作りそのものを固定する。
 */
test.describe("透明のときの作り", () => {
  test.use({ serviceWorkers: "block" });

  test("地を置かず、縁取りで輪郭を残し、裏の海が見えるだけの透け方にする", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("quest_glass", "100"));
    await page.goto("/");
    await waitForVocabulary(page);

    // color-mix() の結果は `color(srgb 1 1 1 / 0.18)` の形で返る
    const alphaOf = (bg: string) => {
      const slash = /\/\s*([\d.]+)\s*\)$/.exec(bg);
      if (slash) return Number(slash[1]);
      const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(bg);
      return rgba ? Number(rgba[1]) : 1;
    };
    const panel = await page.evaluate(() => {
      const el = document.getElementById("level_selection_section")!;
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, blur: s.backdropFilter, shadow: s.textShadow };
    });
    // 地はまったく置かない（半透明ですらない）
    expect(alphaOf(panel.bg), panel.bg).toBe(0);
    expect(panel.blur).toContain("blur(");
    expect(panel.shadow).not.toBe("none");
    // ぼかしは弱く。24px のときは、透明を選んでも裏を泳ぐ海の生き物が形の無いしみになっていた
    expect(Number(/blur\(([\d.]+)px\)/.exec(panel.blur)?.[1]), "ぼかしが強すぎて背景の形が残らない").toBeLessThanOrEqual(6);

    // カードの中の選択欄・ボタン・問題数の台も、地をほとんど置かない
    // （不透明のままだと、カードの面積の大半がふさがって透明にした意味が無かった）
    for (const sel of ["#select_study_level", "#btn_junior_sentence", '[data-testid="count_picker"] [role="group"]']) {
      const bg = await page.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
      expect(alphaOf(bg), `${sel} の地が不透明のまま（${bg}）`).toBeLessThan(0.5);
    }
    // ただし選んでいる問題数は透かさない（台と同じ地になると、どれを選んでいるのか分からない）
    const pressed = await page.locator("#btn_question_count_10").evaluate(e => getComputedStyle(e).backgroundColor);
    expect(alphaOf(pressed), `選んでいる問題数まで透けている（${pressed}）`).toBe(1);
    // 「今日」のほかのカードも透かす（1枚だけ透けても、残りの裏で生き物が隠れる）
    const progress = await page.locator("#today_progress").evaluate(e => getComputedStyle(e).backgroundColor);
    expect(alphaOf(progress), progress).toBe(0);

    // 塗りつぶしボタンの縁取りは、文字（白）と反対の暗い色にする。
    // カードの縁取り（明るいテーマでは白）をそのまま継ぐと、白い文字に白い縁が付いて意味がない
    const chip = await page.evaluate(() => {
      const el = document.getElementById("btn_junior_word")!;
      return getComputedStyle(el).textShadow;
    });
    expect(chip).toContain("rgba(0, 0, 0");
  });

  /**
   * 明るいテーマで暗い海（薄明の海・深海）の上のカードを透かすと、墨色の文字が暗い海の上に乗って読めない
   * （白い縁取りがにじんで見えるだけ）。そこでは中身を暗いテーマ（海）の色にして、白い文字・紺の縁取りで描く。
   * 明るい海（浅瀬〜沖）では明るいテーマのまま。以前は深さによらず白い文字にしていたので、透明度を上げてから
   * テーマを切り替えても、カードの中のボタンも文字も色が変わらなかった。
   * 海でない背景（ジャングルの飾り・写真）の上では、これまでどおり墨色に白い縁取り。
   */
  test("明るいテーマでも、暗い海の上なら白い文字と紺の縁取りで描き、明るい海の上ならテーマどおりに描く", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("quest_glass", "100");
    });
    await page.goto("/");
    await waitForVocabulary(page);
    const look = () => page.evaluate(() => {
      const s = getComputedStyle(document.getElementById("new_words_heading")!);
      const lum = (c: string) => {
        const [r, g, b] = c.match(/[\d.]+/g)!.map(Number);
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      };
      const pressed = getComputedStyle(document.getElementById("btn_question_count_10")!).backgroundColor;
      return { text: lum(s.color), halo: lum(/rgba?\([^)]*\)/.exec(s.textShadow)![0]), pressed: lum(pressed) };
    });
    // 浅瀬（明るい水色の海）：明るいテーマのまま（墨色の文字・白い縁取り・白い問題数の札）
    let v = await look();
    expect(v.text, "明るい海の上で文字が墨色でない").toBeLessThan(0.3);
    expect(v.halo).toBeGreaterThan(0.8);
    expect(v.pressed, "選んでいる問題数が明るいテーマの色でない").toBeGreaterThan(0.8);
    // テーマを切り替えると、カードの中の文字もボタンも変わる
    await page.locator('#navigation_bar button[aria-label="暗いテーマに切り替え"]').click();
    await expect.poll(async () => (await look()).text, { timeout: 2000 }).toBeGreaterThan(0.8);
    // 地の色には200msの遷移が掛かっているので、落ち着くまで待つ
    await expect.poll(async () => (await look()).pressed, { message: "暗いテーマにしても問題数の札が白いまま", timeout: 2000 }).toBeLessThan(0.3);
    await page.locator('#navigation_bar button[aria-label="明るいテーマに切り替え"]').click();
    await expect.poll(async () => (await look()).text, { timeout: 2000 }).toBeLessThan(0.3);

    // 薄明の海（暗い海）：明るいテーマでも白い文字・紺の縁取り
    await page.evaluate(() => localStorage.setItem("quest_ocean_reached", "twilight"));
    await page.reload();
    await waitForVocabulary(page);
    v = await look();
    expect(v.text, "暗い海の上で文字が白くない").toBeGreaterThan(0.8);
    expect(v.halo, "暗い海の上で縁取りが暗くない").toBeLessThan(0.3);
    // ヘッダーは不透明なので、明るいテーマのまま
    expect(await page.locator("#navigation_bar").evaluate(e => e.closest(".dark"))).toBeNull();

    // 海の3D背景を使わない人（ジャングルの飾り）は、これまでどおり
    await page.evaluate(() => localStorage.setItem("quest_bg_ocean_choice", "off"));
    await page.reload();
    await waitForVocabulary(page);
    v = await look();
    expect(v.text).toBeLessThan(0.3);
    expect(v.halo).toBeGreaterThan(0.8);
  });
});

/**
 * カードの透明度のつまみ（ヘッダー）。
 *
 * 広い画面ではヘッダーの中、スマホでは「透明度と背景」のボタンから開く。
 * スマホのヘッダーは iPhone 14（幅390）で点数が大きいと 44px しか余らないので、
 * はみ出さないこと・開いても本文を押し下げないことを本物のブラウザで見る。
 */
test.describe("カードの透明度のつまみ", () => {
  test.use({ serviceWorkers: "block" });
  const panelAlpha = (page: Page) => page.evaluate(() => {
    const bg = getComputedStyle(document.getElementById("level_selection_section")!).backgroundColor;
    // color-mix() の結果は `color(srgb 1 1 1 / 0.6)` の形、不透明なら rgb() で返る
    const slash = /\/\s*([\d.]+)\s*\)$/.exec(bg);
    if (slash) return Number(slash[1]);
    const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(bg);
    return rgba ? Number(rgba[1]) : 1;
  });

  test("広い画面ではヘッダーに並び、動かすとすぐ効いて、開き直しても残る", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForVocabulary(page);
    const slider = page.locator("#header_glass_slider");
    await expect(slider).toBeVisible();
    await expect(page.locator("#btn_header_background")).toBeHidden();
    expect(await panelAlpha(page)).toBe(1);

    await slider.focus();
    await page.keyboard.press("End");
    await expect(slider).toHaveValue("100");
    await expect.poll(() => panelAlpha(page), { timeout: 2000 }).toBe(0);
    await page.keyboard.press("Home");
    await expect.poll(() => panelAlpha(page), { timeout: 2000 }).toBe(1);
    await slider.fill("40");
    // 保存は少し待ってから（ドラッグ中に毎回は書かない）
    await expect.poll(() => page.evaluate(() => localStorage.getItem("quest_glass"))).toBe("40");

    // 開き直すと、React を待たずに同じ濃さで描く（index.html の先頭で当てる）
    await page.reload();
    expect(await page.evaluate(() => [document.documentElement.dataset.glass, document.documentElement.style.getPropertyValue("--glass-t")]))
      .toEqual(["clear", "40"]);
    await waitForVocabulary(page);
    await expect(page.locator("#header_glass_slider")).toHaveValue("40");

    // ほかの画面でも出て、その画面のカードに効く
    await goTab(page, "search");
    const card = page.locator("#main_payload .glass-panel").first();
    await expect(card).toBeVisible();
    await expect(page.locator("#header_glass_slider")).toHaveValue("40");
    const cardAlpha = () => card.evaluate(e => {
      const bg = getComputedStyle(e).backgroundColor;
      const slash = /\/\s*([\d.]+)\s*\)$/.exec(bg);
      return slash ? Number(slash[1]) : 1;
    });
    await expect.poll(cardAlpha, { timeout: 2000 }).toBeCloseTo(0.6, 2);
    await page.locator("#header_glass_slider").fill("0");
    await expect.poll(cardAlpha, { timeout: 2000 }).toBe(1);
  });

  test("スマホではボタンから開き、ヘッダーからはみ出さず、本文を押し下げない", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // 点数と連続日数が大きいほどヘッダーは詰まる
    await page.addInitScript(() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      localStorage.setItem("quest_stats", JSON.stringify({ score: 123450, currentStreak: 128, lastLoginDate: y, completedQuestions: 1, correctAnswers: 1 }));
    });
    await page.goto("/");
    await waitForVocabulary(page);
    const row = page.locator("#navigation_bar > div");
    expect(await row.evaluate(e => e.scrollWidth <= e.clientWidth), "ヘッダーの中身がはみ出している").toBe(true);
    await expect(page.locator("#header_glass_slider")).toBeHidden();

    const before = (await page.locator("#level_selection_section").boundingBox())!.y;
    const button = page.locator("#btn_header_background");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const slider = page.locator("#header_glass_slider_phone");
    await expect(slider).toBeVisible();
    expect((await page.locator("#navigation_bar").boundingBox())!.height).toBeLessThan(80);
    expect((await page.locator("#level_selection_section").boundingBox())!.y, "開くと本文が押し下がる").toBe(before);
    expect(await page.evaluate(LOW_CONTRAST), "開いた欄の文字が読みにくい").toEqual([]);

    await slider.fill("18");
    await expect(page.locator("#header_glass_slider_phone_hint")).toContainText("読みやすさを保ちます");
    await expect.poll(() => panelAlpha(page), { timeout: 2000 }).toBeCloseTo(0.82, 2);

    // Esc で閉じて、押したボタンへ戻る。外を押しても閉じる
    await page.keyboard.press("Escape");
    await expect(slider).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.click();
    await expect(page.locator("#header_glass_slider_phone")).toBeVisible();
    await page.locator("#level_mastery_summary").click();  // 押しても何も起きない文字
    await expect(page.locator("#header_glass_slider_phone")).toHaveCount(0);
  });
});

/**
 * 暗いテーマの利用者に、起動の一瞬だけ明るい地を見せない。
 *
 * テーマの切り替えを React の効果でやっていたため、暗いテーマでも
 * 最初の描画は明るい地だった。地の色には200msの遷移が掛かっている
 * （index.css の transition-property: background-color）ので、
 * 文字だけ先に明るくなり「明るい地に明るい文字」で読めない瞬間ができていた
 * （待機画面のアプリ名で実測 1.51／要 4.5）。
 * いまは index.html の先頭で地の色を決める。
 */
test.describe("起動直後のテーマ", () => {
  test.use({ serviceWorkers: "block" });

  test("ブラウザの上の帯は、端末の設定ではなく選んだテーマの色にする", async ({ page }) => {
    // 端末は暗い・アプリは明るい。media で分けていたときは暗い帯の下に紙の色の画面が出ていた
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("quest_theme", "light");
      }
    });
    await page.goto("/");
    await waitForVocabulary(page);
    const color = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('meta[name="theme-color"]')).map(m => m.getAttribute("content")));
    expect(await color()).toEqual(["#fafaf7"]);
    await page.locator("#theme_toggle_btn").click();
    expect(await color()).toEqual(["#03121d"]);
  });

  test("アプリの JS が動く前から暗いテーマで描く", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    // React を止めて、HTML だけで決まっている状態を見る
    await page.route("**/assets/index-*.js", route => route.abort("failed"));
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.className)).toContain("dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe("rgb(3, 18, 29)");
  });

  test("明るいテーマの端末では暗くしない", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.route("**/assets/index-*.js", route => route.abort("failed"));
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.className)).not.toContain("dark");
  });
});

test("キーボードで移動した先が分かる", async ({ page }) => {
  // ブラウザ既定の outline は auto 1px のほぼ黒で、暗いテーマでは見えない
  for (const theme of ["light", "dark"]) {
    await page.goto("/");
    await page.evaluate(t => localStorage.setItem("quest_theme", t), theme);
    await page.reload();
    await waitForVocabulary(page);

    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return { tag: el.tagName, width: parseFloat(s.outlineWidth), style: s.outlineStyle };
    });
    expect(ring, theme).not.toBeNull();
    expect(ring!.style, theme).not.toBe("none");
    expect(ring!.width, theme).toBeGreaterThanOrEqual(2);
  }
});

test("解答の正誤が読み上げにも伝わる", async ({ page }) => {
  // 〇×は絵で見せているだけなので、読み上げには言葉が要る
  await page.goto("/");
  await waitForVocabulary(page);
  await page.locator("#btn_junior_word").click();
  await expect(page.locator("#quiz_options_container")).toBeVisible();
  await page.locator("#quiz_options_container button").first().click();

  const status = page.locator('[role="status"]').first();
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toContainText(/正解|不正解/);
});

test("長文はキーボードだけで開ける", async ({ page }) => {
  // 一覧のカードは div なので、Tab では素通りしていた
  await page.goto("/reading");
  await expect(page.locator("#vocabulary_loading_screen")).toHaveCount(0, { timeout: 30_000 });
  const open = page.locator("#passages_grid_container button").first();
  await open.focus();
  await open.press("Enter");
  await expect(page.locator("#passage_detail_screen")).toBeVisible();
});

test("起動時に、まだ開いていない画面の JS を読み込まない", async ({ page }) => {
  // すべての画面を静的に import していたため、最初の JS が 862KB あった。
  // 開いた画面だけを読み込むようにして減らしている（src/App.tsx）。
  // 分割は「どのチャンクを取りに行ったか」で確かめる。大きさで見ると
  // 誤差で落ちるし、静的 import に戻したことにも気づけない
  const loaded: string[] = [];
  page.on("response", res => {
    const url = res.url();
    if (url.endsWith(".js")) loaded.push(url.split("/").pop()!);
  });

  await page.goto("/");
  await waitForVocabulary(page);

  const deferred = [
    "Dictionary", "Reading", "Grammar", "AIDiary", "MapAndPuzzle", "passages",
    // タブの「教材」「記録」「メニュー」と、教材の中の単語の取り込み
    "LearnHub", "Records", "MenuScreen", "WordImport",
    // 類義語・語義分別の画面とデータ（データは開いた画面が取りに行く）
    "SynonymQuiz", "SenseQuiz", "synonyms", "senseQuiz"
    // 海の3D背景（three / OceanBackground）は既定で使うが、画面が落ち着いてから読み込む。
    // 「使わない」を選んだ人に届かないことは「海の3D背景は既定で出し…」が見る
  ];
  for (const name of deferred) {
    expect(loaded.filter(f => f.startsWith(name)), `${name} を起動時に読み込んでいる`).toEqual([]);
  }

  // 開いたときに初めて取りに行く
  await goTab(page, "search");
  await expect(page.locator("#dictionary_words_container")).toBeVisible();
  expect(loaded.some(f => f.startsWith("Dictionary")), "辞書を開いても読み込まれない").toBe(true);
});

test("起動時に読み込む JS が大きくなりすぎていない", async ({ page }) => {
  // 単語データ（vocabulary）は別枠で遅れて読み込むので、ここでは数えない
  let bytes = 0;
  page.on("response", async res => {
    const name = res.url().split("/").pop() || "";
    // 海の3D背景（three・OceanBackground）も数えない。最初の画面が出てから、
    // 画面が落ち着くのを待って読み込む背景で、起動を待たせるものではない
    if (!name.endsWith(".js") || /^(vocabulary|three|OceanBackground)-/.test(name)) return;
    const body = await res.body().catch(() => null);
    if (body) bytes += body.length;
  });

  await page.goto("/");
  await waitForVocabulary(page);

  // 実測 427KB（教材・記録・メニューを遅延読み込みにする前は 496KB）。
  // 戻り始めたら気づけるよう、少しだけ余裕を持たせた線
  expect(bytes / 1024, `起動時の JS が ${(bytes / 1024).toFixed(0)}KB`).toBeLessThan(500);
});

test("ビルド済みのファイルを配り、オフラインでも開ける", async ({ page, context }) => {
  // ビルド済みかどうかの判定を NODE_ENV だけで見ていたため、
  // npm start（node dist/server.cjs）でも開発用の Vite ミドルウェアが動き、
  // /sw.js にも index.html が返ってサービスワーカーが登録されていなかった。
  // 判定そのものは tests/serverMode.test.ts が見る。ここは実際の結果を見る
  const sw = await page.request.get("/sw.js");
  expect(sw.headers()["content-type"], "/sw.js が JavaScript として配られていない")
    .toContain("javascript");
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.headers()["content-type"]).toContain("manifest");

  await page.goto("/");
  await waitForVocabulary(page);
  // サービスワーカーが「配り終える」まで待ってから回線を切る。
  //
  // ここは以前 `waitForFunction(async () => ...)` で待っていたが、
  // waitForFunction は async の述語を待たない。返ってきた Promise を
  // そのまま「真」と見なすため、1回目の判定で必ず通っていた。
  // つまり何も待っておらず、前の行までにたまたま時間が経っていたから
  // 通っていただけだった（実測: 切った時点で 38 件中 10 件しか
  // 入っていない）。非同期の判定は expect.poll を使う。
  //
  // 待つ条件は「オフラインで開ける」の前提そのもの:
  //   - このページを制御下に置いている
  //   - 新しいワーカーの入れ替えが済んでいる
  //   - index.html が手元にある
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          if (!reg || reg.installing || reg.waiting) return false;
          if (!navigator.serviceWorker.controller) return false;
          const key = (await caches.keys()).find(k => k.includes("precache"));
          if (!key) return false;
          const cache = await caches.open(key);
          return !!(await cache.match("/index.html", { ignoreSearch: true }));
        }),
      { timeout: 30_000, message: "サービスワーカーが配り終えない" }
    )
    .toBe(true);

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator("#btn_junior_word")).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.setOffline(false);
  }
});

test("学習データを書き出すと、文法の進捗も含まれる", async ({ page }) => {
  await page.goto("/");
  await waitForVocabulary(page);
  await page.evaluate(() =>
    localStorage.setItem("quest_grammar_progress", JSON.stringify({ g_present_perfect: [0, 1] }))
  );
  await page.reload();
  await waitForVocabulary(page);

  await goTab(page, "menu");
  await page.locator("#nav_settings_btn").click();
  const download = page.waitForEvent("download");
  await page.getByText("エクスポート（書き出し）").click();
  const file = await download;
  const path = await file.path();
  const body = JSON.parse(await (await import("fs/promises")).readFile(path!, "utf8"));
  expect(Object.keys(body.data)).toContain("quest_grammar_progress");
  expect(body.data.quest_grammar_progress).toContain("g_present_perfect");
});
