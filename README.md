# Alberta Sign Studio

Design orthographic Alberta guide signs or reconstruct them from photos. Run the app with Node.js 24.

```sh
npm ci
npm run dev
```

Use `npm run build` for a static site in `dist/` and `npm run preview` to serve that build locally. Photos, OCR, rendering, and exports run in the browser. The application bundles the OCR engine and language data, so it requires no API key or external OCR service.

- **Design mode** includes IA-101 A1, A2 and A3 in both roadway sizes, plus a photo-derived IF-6 layout. Edit the legend, choose a route marker or diagram arrow, and adjust variable panel dimensions in millimetres.
- **Photo reconstruction** detects a candidate green sign panel and lets you frame the sign or route-marker assembly you want. It refines the selected edges before reading the sign. Analyze the photo to read the legend and choose a supported template. If there is no reliable match, the studio rebuilds the selected panel using the observed text positions, dividers, and recognized arrows and outlined route shields. Select another detected panel or drag, resize, and rotate the frame to select a different sign in the same image. Review or edit the lettering and symbol placement before exporting. For the Deerfoot Trail reconstruction, choose **Load Exit 243 example**.
- **Exports** include filled and outline SVGs made entirely of paths, with dimensions in millimetres. The OBJ ZIP includes the mesh in metres, with Y up and the face toward positive Z, and its matching MTL. The 3 mm backing depth is an editable modeling default.

The January 2026 IA-101 catalogue supplies panel geometry and exact vectors for the illustrated legends. The September 2026 *Highway Guide and Information Sign Manual* supplies sample lettering and numerals, route markers, and IX-20 diagrams. The Sign lettering control accepts locally licensed ClearviewHwy 5-W, 5-W-R, 4-W, and 3-B font files individually or in a ZIP. Loaded fonts stay in the current tab and editable text uses the appropriate face and its built-in spacing wherever available. ClearviewHwy 5-W and 5-W-R share letterforms and can substitute for each other when the specified spacing series is unavailable. Uncovered characters use extracted PDF glyphs or Barlow Semi Condensed with estimated spacing. Sign settings and the export dialog show which lettering is in use. IF-6 photo geometry and overall scale are estimates and can be adjusted with measured panel dimensions. Reference PDFs and the official catalogue links are available from the app’s Reference library.

Photo reconstruction supports adjacent Class IB direction stacks and a centered straight-ahead marker above two turning stacks, based on manual §A4.4.5. Recognized plaques use the scalable cutlines and face artwork from the Class IB production drawings. Standard-size route markers are 450 × 600 mm and standard tabs are 450 × 300 mm. The photo provides the arrangement and legends. Assembly gaps are estimated and overall dimensions are editable.

The scripts in `scripts/` reproduce the extracted path data with Python and PyMuPDF. Pass the original supplied PDF to `extract_catalogue.py` and the complete September 2026 manual followed by the IA-101 PDF to `extract_manual.py`. Pass Alberta’s Class IX scaled drawings ZIP to `extract_scaled_arrows.py` for guide-sign arrows. Pass the Class IB scaled drawings ZIP to `extract_route_assembly.py` for marker, cardinal-tab and arrow-tab artwork.

## GitHub Pages

In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**. The **Deploy to GitHub Pages** workflow builds and uploads `dist/` on pushes to `main`. To publish immediately after changing the setting, run the workflow manually from the **Actions** tab.
