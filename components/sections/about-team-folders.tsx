"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ScrollReveal } from "@/components/motion/scroll-reveal";
import "./about-team-folders.css";

interface TeamMember {
  id: string;
  name: string;
  monogram: string;
  role: string;
}

interface TeamFolder {
  id: string;
  name: string;
  members: TeamMember[];
}

const TEAM_FOLDERS: TeamFolder[] = [
  {
    id: "leadership",
    name: "Leadership",
    members: [
      {
        id: "raghav",
        name: "Raghav Kulkarni",
        monogram: "RK",
        role: "Leadership & Operations",
      },
      {
        id: "sneha",
        name: "Sneha Deshpande",
        monogram: "SD",
        role: "Leadership & Strategy",
      },
    ],
  },
  {
    id: "engineering",
    name: "Engineering",
    members: [
      {
        id: "aarav",
        name: "Aarav Deshmukh",
        monogram: "AD",
        role: "Lead Frontend Engineer",
      },
      {
        id: "priya",
        name: "Priya Kulkarni",
        monogram: "PK",
        role: "Senior Backend Architect",
      },
      {
        id: "rohan",
        name: "Rohan Joshi",
        monogram: "RJ",
        role: "Mobile App Engineer",
      },
      {
        id: "neha",
        name: "Neha Patil",
        monogram: "NP",
        role: "Cloud & DevOps Engineer",
      },
    ],
  },
  {
    id: "ai-automation",
    name: "AI & Automation",
    members: [
      {
        id: "vikramaditya",
        name: "Vikramaditya Naik",
        monogram: "VN",
        role: "AI & LLM Engineer",
      },
      {
        id: "ananya",
        name: "Ananya Sharma",
        monogram: "AS",
        role: "Automation Lead",
      },
      {
        id: "kabir",
        name: "Kabir Mehta",
        monogram: "KM",
        role: "Data & Analytics Engineer",
      },
    ],
  },
  {
    id: "products",
    name: "Products",
    members: [
      {
        id: "siddharth",
        name: "Siddharth Rao",
        monogram: "SR",
        role: "TriMarkity Lead",
      },
      {
        id: "meera",
        name: "Meera Iyer",
        monogram: "MI",
        role: "1SocialSnap Lead",
      },
      {
        id: "devansh",
        name: "Devansh Verma",
        monogram: "DV",
        role: "SalesApp Engineer",
      },
      {
        id: "tanvi",
        name: "Tanvi Gokhale",
        monogram: "TG",
        role: "HRMS Engineer",
      },
    ],
  },
];

export function AboutTeamFolders() {
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);

  const activeFolder = TEAM_FOLDERS.find((f) => f.id === openFolderId) ?? null;

  useEffect(() => {
    if (!openFolderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenFolderId(null);
    };
    window.addEventListener("keydown", onKeyDown);

    let rafId: number | null = null;
    if (typeof window !== "undefined" && window.innerWidth <= 960) {
      rafId = window.requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView({
          behavior: reducedMotion ? "auto" : "smooth",
          block: "nearest",
        });
      });
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [openFolderId, reducedMotion]);

  const toggleFolder = (id: string) => {
    setOpenFolderId((prev) => (prev === id ? null : id));
  };

  return (
    <section
      className="section about-team-section"
      aria-labelledby="about-team-heading"
    >
      <div className="container">
        <ScrollReveal variant="fade-up" className="about-team-header">
          <h2 id="about-team-heading">Our Teams</h2>
          <p className="about-team-lead">Select a folder to view the team.</p>
        </ScrollReveal>

        <div className="team-folders-grid">
          {TEAM_FOLDERS.map((folder) => {
            const isOpen = folder.id === openFolderId;
            return (
              <button
                key={folder.id}
                type="button"
                className={`team-folder-btn${isOpen ? " is-open" : ""}`}
                aria-expanded={isOpen}
                aria-controls={`team-panel-${folder.id}`}
                onClick={() => toggleFolder(folder.id)}
              >
                <span className="team-folder-visual" aria-hidden="true">
                  <svg
                    className="team-folder-back"
                    viewBox="0 0 224 180"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M0 16C0 7.16344 7.16344 0 16 0H74C81.2 0 87.6 4.1 91.2 10.4L96.8 20H208C216.837 20 224 27.1634 224 36V164C224 172.837 216.837 180 208 180H16C7.16344 180 0 172.837 0 164V16Z"
                      fill="currentColor"
                    />
                  </svg>
                  <span className="team-folder-papers">
                    <span className="team-folder-paper paper-back" />
                    <span className="team-folder-paper paper-front" />
                  </span>
                  <span className="team-folder-flap" />
                </span>
                <span className="team-folder-name">{folder.name}</span>
                <span className="team-folder-count">
                  {folder.members.length} members
                </span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait">
          {activeFolder && (
            <motion.div
              ref={panelRef}
              key={activeFolder.id}
              id={`team-panel-${activeFolder.id}`}
              className="team-folder-panel"
              role="region"
              aria-label={`${activeFolder.name} members`}
              initial={reducedMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="team-panel-bar">
                <h3>{activeFolder.name}</h3>
                <button
                  type="button"
                  className="team-panel-close"
                  onClick={() => setOpenFolderId(null)}
                  aria-label={`Close ${activeFolder.name} folder`}
                >
                  Close
                </button>
              </div>

              <div className="team-members-list">
                {activeFolder.members.map((member) => (
                  <div key={member.id} className="team-member-item">
                    <span className="team-member-avatar" aria-hidden="true">
                      {member.monogram}
                    </span>
                    <div>
                      <p className="team-member-name">{member.name}</p>
                      <p className="team-member-role">{member.role}</p>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
