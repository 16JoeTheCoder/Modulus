# Spec 05 — Brand Showroom, Beginner Learning Loop & Low-Poly Modularity

## 1. Phase 1 (5 Hero OE Cars) -> Phase 2 (9 Brands / 33 OE Models, Zero EVs)
Build the data-driven **Brand -> Model Showroom** once in Phase 1 (rendering only active brands — zero dead tiles). Phase 2 drops in the remaining 4 brands + 28 models as pure JSON data with zero UI churn:

- **Phase 1 — 5 Playable Hero OE Cars (4 Shared Templates, All 3 Propulsions, Proper OE Radiators):**
  1. **Takeda** *(Toyota, `#DC2626`)*: **Kijang Reborn 2.4D** (`Diesel` · 2.4L I4D VGT · FR · MPV template)
  2. **Hinode** *(Honda, `#E11D48`)*: **Civic Type-R FL** (`Gas` · 2.0L I4T · FF · Hatch template)
  3. **Mitsuru** *(Mitsubishi, `#B91C1C`)*: **Lancer Evo IX** (`Gas` · 2.0L I4T · AWD · Sedan template)
  4. **BMK** *(BMW, `#1D6FD8`)*: **M540 Touring** (`48V Mild Hybrid` · 3.0L I6T · AWD · Wagon/Sedan template)
  5. **Scuderia Valenti** *(Ferrari, `#EF4444`)*: **F400 Competizione** (`Gas` · 3.0L V8TT · MR · Wedge template)
- **Phase 2 — Full 9 Brands / 33 OE Models (Adding 4 Brands + 28 Models):**
  - **BMK** *(BMW)*: +`M300 E46` (Gas I6), `M100 Wedge` (Gas MR I6), `M200 CSL` (Gas I6T FR)
  - **Sternwerk** *(Mercedes-Benz, `#94A3B8`)*: `SL-300 Gull` (Gas V8), `C630 Black` (Gas V8TT), `G500D Box` (Diesel I6D)
  - **Takeda** *(Toyota)*: +`Fortuna VRZ 2.8D` (Diesel), `Supra MK4-Z` (Gas I6TT), `GT-86R Club` (Gas Flat-4), `Yaris GR-3` (Gas I3T AWD)
  - **Viertel** *(Audi, `#E2E8F0`)*: `Quattro S1-85` (Gas I5T AWD), `RS60 Avant` (Mild Hybrid V8TT), `R100 GT` (Gas V10 MR)
  - **Scuderia Valenti** *(Ferrari)*: +`4580 Italia` (Gas V8), `8120 Superfast` (Gas V12), `2960 Dino` (48V Mild Hybrid V6TT MR)
  - **Ironclad** *(Ford, `#2563EB`)*: `Mustang 350R` (Gas V8), `GT-40 Le Mans` (Gas V6TT MR), `Ranger Raptor 3.0D` (Diesel V6D TT)
  - **Woking Aero** *(McLaren, `#F97316`)*: `F1-94 GTR` (Gas V12 MR), `720S Aero` (Gas V8TT MR), `Senna Track` (Gas V8TT MR)
  - **Hinode** *(Honda)*: +`NSX-92 R` (Gas V6 MR), `S2000 AP2` (Gas I4 FR), `Brio RS-120` (Gas I4 FF)
  - **Mitsuru** *(Mitsubishi)*: +`Pajero Dakar 2.4D` (Diesel), `Eclipse GSX` (Gas I4T AWD), `Triton Rally 2.4D` (Diesel)

## 2. "Smart-or-Dumb" Beginner Learning Loop (6 Priority-Ordered Mechanic Card Rules)
Show **only the top 1 triggered fault** in plain English in Debrief + a 1-tap button straight into that Lab module (plus a **1-Click "Restore OE Spec"** button in the Lab header so beginners can never brick a car):
1. `engineTempC >= maxSafe - 5` or `engineLimpMode` -> *"Engine overheated & cut power."* -> **Cooling/48V** (`Radiator`)
2. `peakBrakeTempC >= fadeThreshold` -> *"Brakes faded on heavy stops."* -> **Brakes** (`Slotted/Carbon Rotors`)
3. `peakFrontLockup > 0.35` -> *"Front wheels locked under braking."* -> **Brakes** (`Brake Bias / Pads`)
4. `peakRearSlip > 0.40` or `peakScrub > 0.45` -> *"Tires lost grip exiting corners."* -> **Tires** (`Compound / Width`)
5. `bottomedOutCount >= 3` or `diffuserStalled` -> *"Floor scraped and unsettled the car."* -> **Suspension** (`Ride Height / Springs`)
6. `topGearLimiterTime > 1.5s` -> *"Topped out early on the straight."* -> **Drivetrain** (`Taller Final Drive`)

## 3. Low-Poly Modularity & Strict `<18` Draw-Call Budget
- **Phase 1 (`12 DC` Chase Track / `16 DC` Lab / `<=3 DC` exterior hood+mirrors in Cockpit Cam):** 3 DC chassis shell (merged body + glass + emissive un-buried taillights) + 5 DC hinged/detachable rigid subparts (hood, front bumper/splitter, rear wing, diffuser, exhaust) + 4 DC instanced hollow `openEnded` wheels (tires, rims, rotors, scaled calipers clipping red on fitment clash) + 4 DC Open-Hood internals (culled on track when hood closed: block, induction/FMIC, cooling, suspension).
- **Phase 2:** Add GPU 2-state crumpled morph targets (`morphTargetInfluences[0] = damage01`) + vertex-color crease darkening (`uDamage`) + full `I3/I5/Flat-4/V6/V10/V12/Diesel/48V ISG` orange-conduit visuals + singleton `MaterialBank` + `prevCar.dispose()` (`<35 MB` VRAM across 33 cars).
