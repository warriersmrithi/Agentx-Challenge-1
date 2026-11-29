'use strict';
/** StyleFit demo catalogue. Seeded on first start; the AgentX match is also added
 * idempotently to databases that already exist. */
module.exports = [
  {
    "id": "mehrin-wrap-dress-pink-xs",
    "name": "Mehrin Wrap Dress, Pink",
    "subtitle": "Lined wrap dress with a concealed side zip",
    "brand": "Mehrin",
    "category": "Dresses",
    "sizes": ["XS"],
    "colors": ["pink"],
    "price": 3399,
    "originalPrice": null,
    "stock": 6,
    "image": "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Pink Mehrin wrap dress in size XS. Lined with a concealed side zip.",
    "fabric": "Lightweight lined fabric. Follow the garment care label.",
    "recommendedSize": "XS",
    "arSilhouette": "drape-fluid"
  },
  {
    "id": "olive-silk-midi",
    "name": "Olive Belted Silk Midi Dress",
    "subtitle": "100% mulberry silk with gentle hourglass taper",
    "category": "Dresses",
    "price": 185,
    "originalPrice": 220,
    "stock": 14,
    "image": "https://images.unsplash.com/photo-1595777457583-95e059d581b8?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1595777457583-95e059d581b8?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1515372039744-b8f02a3ae446?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Cut on the bias from heavyweight 22-momme organic mulberry silk, this silhouette is engineered to drape effortlessly over natural curves. Includes a matching detachable sash belt, subtle side vent, and adjustable delicate straps.",
    "fabric": "100% Grade 6A Mulberry Silk. Dry clean or gentle hand wash cold.",
    "recommendedSize": "M",
    "arSilhouette": "drape-fluid"
  },
  {
    "id": "linen-tiered-sundress",
    "name": "Linen Tiered Sundress",
    "subtitle": "Breezy organic french linen with subtle smocking",
    "category": "Dresses",
    "price": 142,
    "originalPrice": null,
    "stock": 3,
    "image": "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1595777457583-95e059d581b8?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Artfully gathered tiered tiers crafted from stonewashed Normandy flax. Lightweight, breathable, and designed with discreet on-seam pockets.",
    "fabric": "100% Organic French Flax Linen. Machine wash cold, tumble dry low.",
    "recommendedSize": "S",
    "arSilhouette": "tiered-relaxed"
  },
  {
    "id": "sculptural-wrap-midi",
    "name": "Sculptural Wrap Midi Dress",
    "subtitle": "Structured crepe with asymmetrical neckline",
    "category": "Dresses",
    "price": 195,
    "originalPrice": 240,
    "stock": 9,
    "image": "https://images.unsplash.com/photo-1515372039744-b8f02a3ae446?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1515372039744-b8f02a3ae446?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1595777457583-95e059d581b8?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "A striking architectural crossover silhouette tailored from matte Japanese crepe. Features an origami-inspired pleated hip tuck and interior anchor button.",
    "fabric": "68% Triacetate, 32% Recycled Polyester. Dry clean only.",
    "recommendedSize": "M",
    "arSilhouette": "tailored-wrap"
  },
  {
    "id": "ribbed-knit-tee",
    "name": "Ribbed Fine Knit Tee",
    "subtitle": "Superfine organic cotton with delicate micro-rib",
    "category": "Tops",
    "price": 68,
    "originalPrice": null,
    "stock": 22,
    "image": "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1534126511673-b6899657816a?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "An elevated basic spun from Egyptian Giza organic long-staple cotton. Featherweight gauge with a slim cut that contours naturally without clinging.",
    "fabric": "95% Organic Cotton, 5% Elastane. Machine wash cold inside out.",
    "recommendedSize": "S",
    "arSilhouette": "slim-contour"
  },
  {
    "id": "oversized-poplin-blouse",
    "name": "Oversized Poplin Blouse",
    "subtitle": "Architectural collar with structured cuff detailing",
    "category": "Tops",
    "price": 115,
    "originalPrice": null,
    "stock": 2,
    "image": "https://images.unsplash.com/photo-1534126511673-b6899657816a?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1534126511673-b6899657816a?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Crafted from crisp 120-yarn Italian cotton poplin with exaggerated drop shoulders and mother-of-pearl buttons. Pairs seamlessly tucked or loose.",
    "fabric": "100% Crisp Organic Cotton Poplin. Cool iron or steam.",
    "recommendedSize": "M",
    "arSilhouette": "boxy-drape"
  },
  {
    "id": "relaxed-cashmere-cardigan",
    "name": "Relaxed Cashmere Cardigan",
    "subtitle": "Plush ethical Mongolian yarn with tortoiseshell buttons",
    "category": "Tops",
    "price": 168,
    "originalPrice": 210,
    "stock": 8,
    "image": "https://images.unsplash.com/photo-1434389677669-e08b4cac3105?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1434389677669-e08b4cac3105?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Sustainably sourced Grade-A Mongolian cashmere 2-ply knit. Cloud-like softness with deep patch pockets and relaxed raglan sleeves.",
    "fabric": "100% Sustainable Grade-A Cashmere. Hand wash cold, dry flat.",
    "recommendedSize": "M",
    "arSilhouette": "cozy-knit"
  },
  {
    "id": "pleated-wide-leg-trouser",
    "name": "Pleated Wide Leg Trouser",
    "subtitle": "High rise silhouette with fluid draped leg",
    "category": "Pants & Jeans",
    "price": 155,
    "originalPrice": null,
    "stock": 11,
    "image": "https://images.unsplash.com/photo-1509631179647-0177331693ae?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1509631179647-0177331693ae?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1508427953056-b00b8d78ebf5?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Double front pleats cascade into a sweeping wide leg tailored in breathable lyocell wool twill. Hidden interior hook closure and deep slash pockets.",
    "fabric": "65% Tencel Lyocell, 35% Virgin Wool. Dry clean recommended.",
    "recommendedSize": "M",
    "arSilhouette": "wide-leg"
  },
  {
    "id": "relaxed-straight-denim",
    "name": "Relaxed Raw Straight Denim",
    "subtitle": "13oz selvedge cotton with authentic straight cut",
    "category": "Pants & Jeans",
    "price": 138,
    "originalPrice": null,
    "stock": 16,
    "image": "https://images.unsplash.com/photo-1541099649105-f69ad21f3246?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1541099649105-f69ad21f3246?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Woven on vintage shuttle looms using 100% organic cotton. A timeless mid-rise waist with relaxed thigh and classic straight leg opening.",
    "fabric": "100% Selvedge Organic Cotton. Wash cold inside out, hang dry.",
    "recommendedSize": "28",
    "arSilhouette": "straight-denim"
  },
  {
    "id": "tailored-wool-chino",
    "name": "Tailored Wool Chino",
    "subtitle": "Tapered ankle cut with discreet stretch waistband",
    "category": "Pants & Jeans",
    "price": 172,
    "originalPrice": 195,
    "stock": 4,
    "image": "https://images.unsplash.com/photo-1508427953056-b00b8d78ebf5?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1508427953056-b00b8d78ebf5?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Precision Italian wool with 2% elastane for seamless mobility. Clean flat front with back welt pockets and sharp pressed center crease.",
    "fabric": "98% Italian Super 110s Wool, 2% Elastane. Dry clean.",
    "recommendedSize": "M",
    "arSilhouette": "tapered-trouser"
  },
  {
    "id": "bias-cut-satin-midi",
    "name": "Bias Cut Satin Midi Skirt",
    "subtitle": "Liquid champagne drape with hidden elastic waist",
    "category": "Skirts",
    "price": 118,
    "originalPrice": null,
    "stock": 12,
    "image": "https://images.unsplash.com/photo-1583496661160-fb5886a0aaaa?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1583496661160-fb5886a0aaaa?q=80&w=600&auto=format&fit=crop",
      "https://images.unsplash.com/photo-1582142407894-ec85a1260a46?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Heavyweight silky satin cut on the bias to glide naturally over the hip. Features a concealed comfort waistband and fluid, fluted hemline.",
    "fabric": "100% Heavy Satin Viscose. Gentle cycle wash cold in laundry bag.",
    "recommendedSize": "S",
    "arSilhouette": "bias-midi"
  },
  {
    "id": "pleated-maxi-skirt",
    "name": "Pleated A-Line Maxi Skirt",
    "subtitle": "Sunburst pleats in sun-bleached sand poplin",
    "category": "Skirts",
    "price": 135,
    "originalPrice": 160,
    "stock": 0,
    "image": "https://images.unsplash.com/photo-1582142407894-ec85a1260a46?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1582142407894-ec85a1260a46?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Full-length sunburst accordion pleats creating dynamic movement. Fully lined in soft organic voile with side zip closure.",
    "fabric": "100% Organic Cotton Voile & Poplin. Dry clean or steam only.",
    "recommendedSize": "M",
    "arSilhouette": "pleated-maxi"
  },
  {
    "id": "utility-cargo-skirt",
    "name": "Utility Cargo Column Skirt",
    "subtitle": "Washed olive canvas with deep back slit",
    "category": "Skirts",
    "price": 124,
    "originalPrice": null,
    "stock": 7,
    "image": "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Modern utilitarian style rendered in washed Japanese cotton twill. Detailed with gusseted bellow pockets and brushed antique brass snaps.",
    "fabric": "100% Cotton Milled Twill. Machine wash warm with like colors.",
    "recommendedSize": "M",
    "arSilhouette": "column-skirt"
  },
  {
    "id": "classic-storm-trench",
    "name": "Classic Storm Trench Coat",
    "subtitle": "Weatherproof twill with relaxed raglan sleeves",
    "category": "Outerwear",
    "price": 265,
    "originalPrice": 310,
    "stock": 6,
    "image": "https://images.unsplash.com/photo-1544441893-675973e31985?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1544441893-675973e31985?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Double-breasted gabardine storm trench with horn buttons, storm flap, buckled wrist cinches, and a generous tie belt.",
    "fabric": "100% Water-Repellent Cotton Gabardine. Professional clean.",
    "recommendedSize": "L",
    "arSilhouette": "trench-outer"
  },
  {
    "id": "cocoon-wool-wrap-coat",
    "name": "Cocoon Wool Wrap Coat",
    "subtitle": "Double-faced virgin wool in oatmeal melange",
    "category": "Outerwear",
    "price": 320,
    "originalPrice": null,
    "stock": 1,
    "image": "https://images.unsplash.com/photo-1539533018447-63fcce667823?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1539533018447-63fcce667823?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Hand-stitched double-faced virgin wool coat with an enveloping shawl collar, dropped shoulders, and self-tie wool belt.",
    "fabric": "100% Virgin Double-Faced Wool. Specialty dry clean only.",
    "recommendedSize": "M",
    "arSilhouette": "cocoon-wrap"
  },
  {
    "id": "boxy-cropped-denim-jacket",
    "name": "Boxy Cropped Denim Jacket",
    "subtitle": "Stonewashed vintage finish with dropped shoulders",
    "category": "Outerwear",
    "price": 148,
    "originalPrice": null,
    "stock": 18,
    "image": "https://images.unsplash.com/photo-1543087903-1ac2ec7aa8c5?q=80&w=1000&auto=format&fit=crop",
    "gallery": [
      "https://images.unsplash.com/photo-1543087903-1ac2ec7aa8c5?q=80&w=600&auto=format&fit=crop"
    ],
    "description": "Heavyweight organic washed denim cut with a boxy, slightly cropped proportions, custom shank buttons, and flap chest pockets.",
    "fabric": "100% Organic Cotton Denim. Machine wash cold.",
    "recommendedSize": "M",
    "arSilhouette": "boxy-jacket"
  }
];
