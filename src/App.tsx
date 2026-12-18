import { Route, Routes, useLocation } from "react-router-dom";
import { useEffect } from "react";
import Header from "./components/Header";
import Footer from "./components/Footer";
import Home from "./pages/Home";
import Resume from "./pages/Resume";
import Meet from "./pages/Meet";
import Classes from "./pages/Classes";
import Sc26 from "./pages/Sc26";
import SlideShow from "./pages/SlideShow";
import { SITE_URL, seoFor } from "./seo";

function setMeta(selector: string, attr: string, value: string) {
  document.querySelector(selector)?.setAttribute(attr, value);
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    // Keep the title and share tags in step with the page on client navigation.
    const seo = seoFor(pathname);
    const url = SITE_URL + (seo.path === "/" ? "/" : seo.path);
    document.title = seo.title;
    setMeta('meta[name="description"]', "content", seo.description);
    setMeta('meta[property="og:title"]', "content", seo.title);
    setMeta('meta[property="og:description"]', "content", seo.description);
    setMeta('meta[property="og:url"]', "content", url);
    setMeta('link[rel="canonical"]', "href", url);
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <div className="flex min-h-screen flex-col">
        <Header />
        <main className="flex-1">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/resume" element={<Resume />} />
            <Route path="/meet" element={<Meet />} />
            <Route path="/classes" element={<Classes />} />
            {/* Projects page hidden for now — src/pages/Projects.tsx still exists */}
            <Route path="/sc26" element={<Sc26 />} />
            <Route path="/sc26/:deckId" element={<SlideShow />} />
          </Routes>
        </main>
        <Footer />
      </div>
    </>
  );
}
