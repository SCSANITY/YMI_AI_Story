"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  ArrowDown,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Heart,
  Mic,
  Pause,
  Play,
  Sparkles,
} from "lucide-react";
import { getUiMessage as t } from "@/lib/i18n-messages";
import { closestStep, PORTRAIT_JOURNEY_QUERY } from "./presentation";
import styles from "./HowItWorks.module.css";

const STEPS = [
  { icon: Check, art: styles.stories },
  { icon: Camera, art: styles.portrait },
  { icon: Sparkles, art: styles.preview },
  { icon: BookOpen, art: styles.formats },
  { icon: Heart, art: styles.family },
] as const;
const WIDE_PATH =
  "M120 110 C240 110 240 222 360 222 S480 110 600 110 S720 222 840 222 S960 110 1080 110";

function JourneyPath() {
  return (
    <>
      <svg
        className={styles.wide}
        aria-hidden="true"
        viewBox="0 0 1200 340"
        preserveAspectRatio="none"
      >
        <path d={WIDE_PATH} />
        <circle
          r="5"
          fill="#e88a23"
          style={{ offsetPath: `path('${WIDE_PATH}')` }}
        />
      </svg>
      <svg
        className={styles.tall}
        aria-hidden="true"
        viewBox="0 0 353 620"
        preserveAspectRatio="none"
      >
        <path d="M60 62 C60 124 293 124 293 186 C293 248 60 248 60 310 C60 372 293 372 293 434 C293 496 60 496 60 558" />
      </svg>
    </>
  );
}

function VoiceNote() {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.voicenote}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="customize-recording-info"
        onClick={() => setOpen(!open)}
      >
        <Mic size={19} strokeWidth={1.9} aria-hidden="true" />
        <span>
          <b>{t("product.voiceQuestion")}</b> {t("product.voiceAction")}{" "}
          <strong>{t("product.voiceTiming")}</strong>.
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      <div
        className={styles.extra}
        id="customize-recording-info"
        hidden={!open}
      >
        <p>{t("product.voiceDetails")}</p>
        <a href="#customize-signature-voice">
          {t("product.hearSample")} <ArrowDown size={15} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

export default function HowItWorks() {
  const [activeStep, setActiveStep] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [canCycle, setCanCycle] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const stepRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const cycling = canCycle && !pinned;

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const portrait = window.matchMedia(PORTRAIT_JOURNEY_QUERY);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    let frame = 0;

    function updatePortrait() {
      frame = 0;
      if (!inView || document.hidden || !portrait.matches) return;
      const rects = stepRefs.current.map(
        (node) => node?.getBoundingClientRect() ?? null,
      );
      const nearest = closestStep(rects, window.innerHeight);
      if (nearest !== null) setActiveStep(nearest);
    }
    function schedule() {
      if (inView && portrait.matches && !frame)
        frame = requestAnimationFrame(updatePortrait);
    }
    function refresh() {
      setVisible(inView && !document.hidden);
      setCanCycle(!portrait.matches && !reduced.matches);
      setHovered(false);
      schedule();
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) section.dataset.seen = "true";
      refresh();
    });
    observer.observe(section);
    portrait.addEventListener("change", refresh);
    reduced.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      portrait.removeEventListener("change", refresh);
      reduced.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  useEffect(() => {
    if (!visible || !cycling || hovered) return;
    const timer = window.setInterval(
      () => setActiveStep((i) => (i + 1) % STEPS.length),
      3200,
    );
    return () => window.clearInterval(timer);
  }, [visible, cycling, hovered]);

  function select(index: number) {
    setActiveStep(index);
    if (canCycle) setPinned(true);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = STEPS.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = index === 0 ? last : index - 1;
        break;
      case "ArrowRight":
        next = index === last ? 0 : index + 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    stepRefs.current[next]?.focus();
    select(next);
  }

  return (
    <section
      ref={sectionRef}
      className={styles.flight}
      data-product-section="how"
      aria-labelledby="customize-how-title"
      data-frozen={!visible || (canCycle && (pinned || hovered))}
    >
      <div className={styles.cloudscape} aria-hidden="true" />
      <header>
        <h2 id="customize-how-title">
          {t("product.howTitle")} <em>{t("product.howAccent")}</em>
        </h2>
        <div className={styles.motto}>{t("product.howEyebrow")}</div>
      </header>
      {canCycle && (
        <button
          type="button"
          className={styles.player}
          onClick={() => setPinned(!pinned)}
          aria-label={t(
            cycling ? "product.pauseJourney" : "product.resumeJourney",
          )}
        >
          {cycling ? (
            <Pause aria-hidden="true" size={14} fill="currentColor" />
          ) : (
            <Play aria-hidden="true" size={14} fill="currentColor" />
          )}
        </button>
      )}
      <div
        className={styles.trail}
        role="group"
        aria-labelledby="customize-how-title"
      >
        <JourneyPath />
        {STEPS.map(({ icon: Icon, art }, index) => {
          const key = `product.step${index + 1}`;
          return (
            <button
              key={key}
              type="button"
              ref={(node) => {
                stepRefs.current[index] = node;
              }}
              className={styles.chapter}
              aria-pressed={activeStep === index}
              style={
                {
                  "--i": index,
                  "--rot": index % 2 ? "7deg" : "-7deg",
                } as CSSProperties
              }
              onMouseEnter={() => {
                if (cycling && window.matchMedia("(hover: hover)").matches) {
                  setHovered(true);
                  setActiveStep(index);
                }
              }}
              onMouseLeave={() => setHovered(false)}
              onClick={() => select(index)}
              onKeyDown={(event) => navigate(event, index)}
              onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible"))
                  select(index);
              }}
            >
              <span className={styles.picture}>
                <span
                  className={`${styles.painting} ${art}`}
                  role="img"
                  aria-label={t(key + "Alt")}
                >
                  {index === 2 && <span className={styles.beforeArt} />}
                </span>
                <span className={styles.count}>{index + 1}</span>
                <span className={styles.label} aria-hidden="true">
                  <Icon size={14} />
                  {t(key + "Chip")}
                </span>
                <Sparkles
                  className={styles.shine}
                  aria-hidden="true"
                  strokeWidth={1.4}
                  size={27}
                />
              </span>
              <span className={styles.description}>
                <strong>{t(key + "Title")}</strong>
                <span>{t(key + "Sub")}</span>
              </span>
              {index < STEPS.length - 1 && (
                <span className={styles.turn} aria-hidden="true">
                  <ChevronRight size={16} strokeWidth={2.5} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <VoiceNote />
    </section>
  );
}
