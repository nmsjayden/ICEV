// ==UserScript==
// @name         CEV Auto-Fill + Persistent Toasts + Full QA
// @namespace    http://tampermonkey.net/
// @version      3.5
// @description  Auto-fill CEV questions with persistent toasts, debug logs, and reliable dropdown filling (fixed hidden selects)
// @author       You
// @match        https://login.icevonline.com/mycourses/*/lesson/*/CEV*_Assess*/*
// @match        https://login.icevonline.com/mycourses/*/lesson/*/CEV*_Assess*
// @match        https://login.icevonline.com/mycourses/*/lesson/*
// @match        https://login.icevonline.com/mycourses/*/lesson/*/summary*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    "use strict";

    /* =========================================================
       CONFIG
    ========================================================= */

    const STORAGE_KEY = "CEV_QA_MAP";
    const WAIT_INTERVAL = 400;
    const TIMEOUT = 20000;
    const POST_LOAD_DELAY = 700;

    /* =========================================================
       MULTI-ZONE SMART TOAST SYSTEM
    ========================================================= */
const Toast = (() => {
    const container = document.createElement("div");
    Object.assign(container.style, {
        position: "fixed",
        bottom: "20px",
        right: "20px",
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        zIndex: "2147483647",
        pointerEvents: "none",
        maxWidth: "320px"
    });

    document.documentElement.appendChild(container);

    function show(message, type = "info", duration = 3500) {
        const toast = document.createElement("div");
        toast.textContent = message;

        const colors = {
            info: "#3b82f6",
            filled: "#10b981",
            status: "#ef4444"
        };

        Object.assign(toast.style, {
            background: "rgba(25,25,25,0.95)",
            color: "#fff",
            padding: "10px 14px",
            borderRadius: "10px",
            fontSize: "14px",
            lineHeight: "1.4",
            boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
            borderLeft: `4px solid ${colors[type] || colors.info}`,
            opacity: "0",
            transform: "translateY(10px)",
            transition: "all 0.2s ease",
            backdropFilter: "blur(6px)"
        });

        container.appendChild(toast);

        requestAnimationFrame(() => {
            toast.style.opacity = "1";
            toast.style.transform = "translateY(0)";
        });

        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(10px)";
            setTimeout(() => toast.remove(), 200);
        }, duration);
    }

    return {
        showFilled: (msg, d) => show(msg, "filled", d),
        showInfo: (msg, d) => show(msg, "info", d),
        showStatus: (msg, d) => show(msg, "status", d)
    };
})();

    const log = (msg, error = false) => {
        console.log(msg);
        if (error) Toast.showStatus(msg);
        else Toast.showInfo(msg);
    };

    /* =========================================================
       UTILITIES
    ========================================================= */

    const wait = ms => new Promise(r => setTimeout(r, ms));

    const trimText = (value) => {
        if (!value) return "";

        // If it's a DOM element, extract text safely
        if (typeof value === "object" && value.textContent !== undefined) {
            value = value.textContent;
        }

        if (typeof value !== "string") return "";

        return value.replace(/\s+/g, " ").trim();
    };

    const queryAll = (sel, root = document) =>
        Array.from(root.querySelectorAll(sel));

    function isVisible(el) {
        if (!el) return false;

        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();

        return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            style.opacity !== "0" &&
            rect.width > 0 &&
            rect.height > 0
        );
    }

    function getLessonID() {
        const match = location.pathname.match(/\/lesson\/\d+\/([^\/]+)/);
        return match ? match[1] : null;
    }

    /* =========================================================
       LOAD WAITERS
    ========================================================= */

    async function waitForLessonLoad(timeout = TIMEOUT) {
        const start = Date.now();

        while (Date.now() - start < timeout) {
            const lessonEl = document.querySelector(
                ".lrn_response_innerbody, .lrn-assess-content"
            );

            if (lessonEl && isVisible(lessonEl) && lessonEl.children.length > 0) {
                await wait(POST_LOAD_DELAY);
                log("Lesson content fully loaded");
                return true;
            }

            await wait(WAIT_INTERVAL);
        }

        log("Timeout waiting for lesson load", true);
        return false;
    }

    async function waitForSummaryLoad(timeout = TIMEOUT) {
        const start = Date.now();

        while (Date.now() - start < timeout) {
            const scoreCanvas = document.querySelector(".scoreCanvas");

            if (
                scoreCanvas &&
                scoreCanvas.getAttribute("style") &&
                isVisible(scoreCanvas)
            ) {
                await wait(POST_LOAD_DELAY);
                log("Summary page fully loaded");
                return true;
            }

            await wait(WAIT_INTERVAL);
        }

        log("Timeout waiting for summary page load", true);
        return false;
    }

    /* =========================================================
       SUMMARY PARSER
    ========================================================= */

    async function parseSummary() {
        log("Parsing summary page...");

        const qaMap = {};
        const lessonID = getLessonID();

        if (!lessonID) {
            log("Cannot detect lesson ID", true);
            return;
        }

        /* ---------- Dropdowns ---------- */

        queryAll(".lrn_clozedropdown").forEach((container, i) => {
            const questionEl =
                container.querySelector(".lrn_response_input") ||
                container.querySelector(".lrn_stimulus_content");

            const question =
                trimText(questionEl)?.replace(/\s+/g, " ") ||
                `Dropdown Question ${i + 1}`;

            const answers = Array.from(
                    container.querySelectorAll("li .lrn_responseText")
                )
                .map(trimText)
                .filter(Boolean);

            if (answers.length) {
                qaMap[question] = {
                    type: "dropdown",
                    answers
                };
            }
        });

        /* ---------- Token Highlight ---------- */

        queryAll(".lrn_tokenhighlight_text").forEach((container, i) => {
            const question =
                trimText(
                    container
                    .closest(".lds-root")
                    ?.querySelector(".lrn_stimulus_content")
                ) || `Token Highlight Question ${i + 1}`;

            const answers = queryAll(".lrn_valid span", container)
                .map(trimText)
                .filter(Boolean);

            if (answers.length) {
                qaMap[question] = {
                    type: "token",
                    answers
                };
            }
        });

        /* ---------- MCQ ---------- */

        queryAll(".lrn_mcq").forEach((mcq, i) => {
            const question =
                trimText(mcq.querySelector(".lrn_stimulus_content")) ||
                `MCQ ${i + 1}`;

            const answer = queryAll("label.lrn-label", mcq)
                .find(label =>
                    trimText(label.querySelector(".sr-only"))?.includes(
                        "this is the correct answer"
                    )
                )
                ?.querySelector(".lrn_contentWrapper")
                ?.textContent.trim();

            if (answer) {
                qaMap[question] = {
                    type: "choice",
                    answer
                };
            }
        });
        /* ---------- Image Cloze ---------- */
        queryAll(".lrn_imageclozedropdown").forEach(widget => {
            const container = widget.querySelector(".lrn_imagecloze_container");
            const answerList = widget.querySelector(".lrn_correctAnswerList");
            const img = container?.querySelector("img.lrn_imagecloze_image");

            if (!container || !answerList || !img) return;

            const imageURL = img.src.split("?")[0];

            const answers = queryAll(".lrn_responseText", answerList)
                .map(trimText)
                .filter(Boolean);

            if (!answers.length) return;

            if (!qaMap.imageCloze) qaMap.imageCloze = {};

            qaMap.imageCloze[imageURL] = {
                type: "imagecloze",
                answers
            };

            console.log(`[ImageCloze] ✔ Parsed ${answers.length} answers for image:`, imageURL);
        });


        /* ---------- Cloze / Drag (Association) ---------- */

        (() => {
            console.group("[CEV][SUMMARY][ASSOC] Parsing association questions");

            const tables = queryAll(".lrn_assoc_table");
            const answerLists = queryAll(".lrn_correctAnswerList");

            console.log("Tables:", tables.length);
            console.log("Answer lists:", answerLists.length);

            const globalAssocMap = {};

            tables.forEach((table, index) => {
                console.group(`[CEV][SUMMARY] Table ${index + 1}`);

                const rows = queryAll(".lrn_assoc_row", table);
                const answers = queryAll(".lrn_responseText", answerLists[index])
                    .map(trimText)
                    .filter(Boolean);

                rows.forEach((row, i) => {
                    const question = trimText(row.querySelector(".lrn_assoc_question"));
                    const answer = answers[i];

                    if (!question || !answer) {
                        console.warn("⚠️ Skipping invalid entry", {
                            question,
                            answer
                        });
                        return;
                    }

                    globalAssocMap[question] = answer;
                    console.log("✅ MAP:", question, "→", answer);
                });

                console.groupEnd();
            });

            if (Object.keys(globalAssocMap).length) {
                qaMap.assoc = {
                    type: "assoc",
                    answers: globalAssocMap
                };
                console.log("[CEV][SUMMARY] ✔ Saved GLOBAL assoc map");
            } else {
                console.warn("[CEV][SUMMARY] ❌ No assoc data saved");
            }

            console.groupEnd();
        })();

        /* ---------- Matrix ---------- */

        queryAll(".lrn_choicematrix_type_inline").forEach((matrix, i) => {
            const question =
                trimText(
                    matrix
                    .closest(".lds-root")
                    ?.querySelector(".lrn_stimulus_content")
                ) || `Matrix Question ${i + 1}`;

            const answers = {};

            queryAll("tr.lrn_stem", matrix).forEach(row => {
                const statement = trimText(
                    row.querySelector("th .lrn-stem-text")
                );

                const correctTd = row.querySelector("td.lrn_valid");

                const correctLabel = trimText(
                    correctTd?.querySelector("label .lrn_option_text")
                );

                if (statement && correctLabel) {
                    answers[statement] = correctLabel;
                }
            });

            if (Object.keys(answers).length) {
                qaMap[question] = {
                    type: "matrix",
                    answers
                };
            }
        });

        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                lessonID,
                qaMap
            })
        );

        log(`Summary parsed and QA map saved for lesson ${lessonID}`);
    }

    /* =========================================================
       SELECT HELPERS
    ========================================================= */

    function selectNativeCloze(selectEl, answerText) {
        if (!selectEl) return false;

        const option = Array.from(selectEl.options).find(
            opt => opt.textContent.trim() === answerText
        );

        if (!option) {
            console.warn("[Native Cloze] Option not found:", answerText);
            return false;
        }

        selectEl.value = option.value;

        selectEl.classList.remove("lrn_invisible");
        selectEl.removeAttribute("aria-hidden");
        selectEl.tabIndex = 0;

        ["input", "change", "blur"].forEach(type =>
            selectEl.dispatchEvent(new Event(type, {
                bubbles: true
            }))
        );

        console.log("[Native Cloze] Filled:", answerText);
        return true;
    }

    function selectDropdownAnswer(container, answerText) {
        const dropdownBtn = container.querySelector(
            ".lrn_cloze_select_button"
        );

        if (!dropdownBtn) return false;

        if (!dropdownBtn.classList.contains("open")) dropdownBtn.click();

        const options = Array.from(
            container.querySelectorAll(".lrn_cloze_select_option")
        ).filter(opt => trimText(opt) === answerText);

        if (options.length) {
            options[0].click();

            if (dropdownBtn.classList.contains("open")) dropdownBtn.click();

            Toast.showFilled(`Dropdown filled: "${answerText}"`);
            console.log(`[Dropdown] Filled "${answerText}"`);
            return true;
        }

        console.warn(`[Dropdown] Option not found for "${answerText}"`);
        return false;
    }

    /* =========================================================
       FILL ASSESSMENT
    ========================================================= */
    async function fillAssessment() {
        log("Filling assessment...");

        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
        const lessonID = getLessonID();

        if (!saved.qaMap || saved.lessonID !== lessonID) {
            log(
                "⚠️ No QA map detected for this lesson. Please fail the lesson at least once and wait for the summary page to parse before trying to fill answers.",
                true
            );
            return;
        }

        const qaMap = saved.qaMap;

        /* ---------- DROPDOWNS ---------- */
        queryAll(".lrn_clozedropdown").forEach((container, qIndex) => {
            const qData = Object.values(qaMap).filter(q => q.type === "dropdown")[qIndex];
            if (!qData) return;

            const selects = container.querySelectorAll("select");

            selects.forEach((select, i) => {
                const answer = qData.answers[i];
                if (!answer) return;

                const option = Array.from(select.options).find(opt => opt.textContent.trim() === answer);

                if (option) {
                    select.selectedIndex = Array.from(select.options).indexOf(option);
                    select.dispatchEvent(new Event("change", {
                        bubbles: true
                    }));
                    Toast.showFilled(`Dropdown filled: "${answer}"`);
                    console.log(`[Dropdown] Filled "${answer}"`);
                }
            });
        });
        /* ---------- Image Cloze Fill ---------- */
        queryAll(".lrn_imagecloze_container").forEach(container => {
            const img = container.querySelector("img.lrn_imagecloze_image");
            if (!img) return;

            const imageURL = img.src.split("?")[0];

            const imageData = qaMap.imageCloze?.[imageURL];
            if (!imageData) {
                console.warn("[ImageCloze] No saved data for:", imageURL);
                return;
            }

            const answers = imageData.answers;

            const dropdowns = queryAll(".lrn_imagecloze_response select", container);

            dropdowns.forEach((select, index) => {
                const correctText = answers[index];
                if (!correctText) return;

                const options = [...select.options];

                const match = options.find(opt => {
                    const optionText = trimText(opt.textContent || opt.innerText);
                    return optionText === correctText;
                });


                if (!match) {
                    console.warn(`[ImageCloze] Could not match "${correctText}"`);
                    return;
                }

                select.value = match.value;

                // Trigger Learnosity change detection
                select.dispatchEvent(new Event("change", {
                    bubbles: true
                }));
                select.dispatchEvent(new Event("input", {
                    bubbles: true
                }));

                console.log(`[ImageCloze] ✔ Filled: ${correctText}`);
            });
        });

        /* ---------- OTHER TYPES ---------- */
        queryAll(".lds-root").forEach(q => {
            const stimulus = trimText(q.querySelector(".lrn_stimulus_content"));
            if (!stimulus) return;

            const qData = qaMap[stimulus];
            if (!qData) return;

            switch (qData.type) {
                case "token":
                    queryAll(".lrn_token", q)
                        .filter(
                            t =>
                            qData.answers.includes(trimText(t.querySelector("span"))) &&
                            t.getAttribute("aria-pressed") !== "true"
                        )
                        .forEach(t => t.click());
                    break;

                case "choice":
                    queryAll("label.lrn-label", q)
                        .filter(l => trimText(l.querySelector(".lrn_contentWrapper")) === qData.answer)
                        .forEach(l => l.click());
                    break;

                case "cloze":
                    Object.values(qData.answers).forEach(answer => {
                        const dropZone = queryAll(".lrn_response_container", q).find(
                            dz => trimText(dz.querySelector(".lrn_btn_drag .lrn_item")) !== answer
                        );
                        if (!dropZone) return;

                        const draggable = queryAll(".lrn_btn_drag .lrn_item").find(i => trimText(i) === answer)?.parentElement;
                        if (!draggable) return;

                        draggable.click();
                        dropZone.click();

                        Toast.showFilled(`Cloze filled: "${answer}"`);
                        console.log(`[Cloze] Filled "${answer}"`);
                    });
                    break;

                case "matrix":
                    queryAll("tr.lrn_stem", q).forEach(row => {
                        const statement = trimText(row.querySelector("th .lrn-stem-text"));
                        const correctAnswer = qData.answers[statement];
                        if (!correctAnswer) return;

                        queryAll("td.lrn_option", row).forEach(td => {
                            const input = td.querySelector("input[type=radio]");
                            const optionText = trimText(td.querySelector("label .lrn_option_text"));
                            if (input && optionText === correctAnswer) {
                                input.click();
                                console.log(`[Matrix] Filled "${statement}" → "${correctAnswer}"`);
                            }
                        });
                    });
                    break;
            }
        });

        /* ---------- Drag-Drop / Cloze Association ---------- */
        (() => {
            console.group("[CEV][LESSON][ASSOC] Filling association questions");

            const assocData = qaMap.assoc;

            if (!assocData || !assocData.answers) {
                console.warn("[CEV][LESSON] ❌ No assoc data found");
                console.groupEnd();
                return;
            }

            const allQuestions = Object.keys(assocData.answers);
            console.log("Stored questions:", allQuestions.length);

            const tables = queryAll(".lrn_assoc_table");

            tables.forEach((table, tableIndex) => {
                console.group(`[CEV][LESSON] Table ${tableIndex + 1}`);

                const rows = queryAll(".lrn_assoc_row", table);

                rows.forEach(row => {
                    const question = trimText(row.querySelector(".lrn_assoc_question"));
                    const answer = assocData.answers[question];

                    if (!question) {
                        console.warn("⚠️ Missing question text");
                        return;
                    }

                    if (!answer) {
                        console.warn("⚠️ No answer for question:", question);
                        return;
                    }

                    const dropZone = row.querySelector(".lrn_response_container");
                    const draggable = queryAll(".lrn_btn_drag .lrn_item")
                        .find(el => trimText(el) === answer)
                        ?.parentElement;

                    if (!dropZone || !draggable) {
                        console.error("❌ Drag/drop elements missing", {
                            question,
                            answer
                        });
                        return;
                    }

                    draggable.click();
                    dropZone.click();

                    console.log("✅ FILLED:", question, "→", answer);
                    Toast.showFilled(`Drag-drop filled: ${answer}`);
                });

                console.groupEnd();
            });

            console.groupEnd();
        })();

        log("Assessment fill complete");
    }
    async function clickLastReviewItem() {
        const timeout = 5000;
        const interval = 100;
        const start = Date.now();
        let items = [];

        while (Date.now() - start < timeout) {
            items = Array.from(document.querySelectorAll(".items-grid li.item-card"));
            if (items.length) break;
            await new Promise(r => setTimeout(r, interval));
        }

        if (!items.length) {
            console.warn("[CEV][REVIEW] No review items found");
            return;
        }

        const lastItem = items[items.length - 1];

        // Ensure it's visible
        lastItem.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });

        // Trigger click
        const innerClickTarget = lastItem.querySelector(".inner") || lastItem;
        ["pointerover", "pointerdown", "pointerup", "click"].forEach(type =>
            innerClickTarget.dispatchEvent(new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                view: window,
                pointerType: "mouse"
            }))
        );

        lastItem.focus({
            preventScroll: true
        });

        Toast.showInfo(`Clicked last item: ${lastItem.dataset.reference || lastItem.textContent.trim()}`);
        console.log("[CEV][REVIEW] Auto-clicked last review item:", lastItem);
    }

    /* =========================================================
       NAVBAR REMOVAL
    ========================================================= */

    (function removeNavbarForever() {
        const REMOVE = () => {
            document
                .querySelectorAll(".nav, #main-navbar")
                .forEach(el => el.remove());
        };

        REMOVE();

        const observer = new MutationObserver(() => REMOVE());

        observer.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    })();

    /* =========================================================
       MAIN
    ========================================================= */

    (async function main() {
        if (location.href.includes("/summary")) {
            const loaded = await waitForSummaryLoad();
            if (loaded) await parseSummary();
        } else {
            const loaded = await waitForLessonLoad();
            if (loaded) await fillAssessment();

            // Call after assessment fill
            await clickLastReviewItem();
        }
    })();

})();
