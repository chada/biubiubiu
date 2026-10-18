import "@fontsource-variable/inter";
import "./video.css";
import { Composition } from "remotion";
import { Hero, HERO_FRAMES, type HeroProps } from "./Hero";

export const FPS = 30;

export function Root() {
  return (
    <Composition
      id="hero"
      component={Hero}
      durationInFrames={HERO_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ locale: "en", theme: "light" } satisfies HeroProps}
    />
  );
}
