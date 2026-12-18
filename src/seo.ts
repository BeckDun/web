// Per-page titles and descriptions. Used by the browser (App.tsx updates the
// head on navigation) and by scripts/prerender.mjs, which bakes them into the
// static HTML that search engines and link previews read.
export const SITE_URL = "https://beckettdunlavy.com";

export type PageSeo = {
  path: string;
  title: string;
  description: string;
};

export const pages: PageSeo[] = [
  {
    path: "/",
    title: "Beckett Dunlavy | Software Engineer, SI Infrastructure at Tesla",
    description:
      "Beckett Dunlavy is a Software Engineer on SI Infrastructure at Tesla and a December 2026 graduate of the University of New Mexico (BS in Computer Science, minor in German Language), focused on high performance computing.",
  },
  {
    path: "/resume",
    title: "Resume | Beckett Dunlavy",
    description:
      "Resume of Beckett Dunlavy: Software Engineer at Tesla, HPC research at the University of New Mexico, and Student Cluster Competition experience.",
  },
  {
    path: "/sc26",
    title: "Team UNM at SC26 | Beckett Dunlavy",
    description:
      "Team UNM at SC26 (SCC Connect) in Chicago, November 2026, managed by Beckett Dunlavy. Meet the team, coaches and timeline.",
  },
  {
    path: "/classes",
    title: "Classes | Beckett Dunlavy",
    description:
      "Coursework Beckett Dunlavy took at the University of New Mexico and abroad, including high performance computing, parallel processing and operating systems.",
  },
  {
    path: "/meet",
    title: "Meet with Beckett Dunlavy",
    description: "Book a time to meet with Beckett Dunlavy.",
  },
];

export function seoFor(pathname: string): PageSeo {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return pages.find((p) => p.path === clean) ?? pages[0];
}
