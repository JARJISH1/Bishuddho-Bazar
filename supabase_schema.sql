-- ==========================================
-- BISHUDDHO BAZAR - SUPABASE DATABASE SCHEMA
-- ==========================================
-- Use this script in the Supabase SQL Editor to initialize your database structure.
-- This sets up the necessary tables, triggers, indices, bucket storage configurations,
-- and Row Level Security (RLS) policies for secure operations.

-- -------------------------------------------------------------
-- 1. DROP EXISTING TABLES & POLICIES (FOR A CLEAN START)
-- -------------------------------------------------------------
-- DROP TABLE IF EXISTS order_items CASCADE;
-- DROP TABLE IF EXISTS orders CASCADE;
-- DROP TABLE IF EXISTS products CASCADE;
-- DROP TABLE IF EXISTS categories CASCADE;
-- DROP TABLE IF EXISTS settings CASCADE;
-- DROP TABLE IF EXISTS uploaded_images CASCADE;

-- -------------------------------------------------------------
-- 2. CREATE SCHEMAS & TABLES
-- -------------------------------------------------------------

-- Categories Table
CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_bangla TEXT NOT NULL,
    name_english TEXT NOT NULL,
    slug TEXT NOT NULL,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive'))
);

-- Products Table
CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_bangla TEXT NOT NULL,
    name_english TEXT NOT NULL,
    description TEXT,
    price NUMERIC NOT NULL DEFAULT 0,
    sale_price NUMERIC NOT NULL DEFAULT 0,
    category TEXT REFERENCES categories(id) ON DELETE SET NULL,
    stock INTEGER NOT NULL DEFAULT 20,
    image_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    unit TEXT DEFAULT '১ কেজি',
    is_flash_sale BOOLEAN DEFAULT false,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    variants_list JSONB DEFAULT '[]'::jsonb
);

-- Orders Table
CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_address TEXT NOT NULL,
    delivery_area TEXT NOT NULL DEFAULT 'inside_dhaka',
    shipping_cost NUMERIC NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'cod',
    payment_details JSONB DEFAULT '{}'::jsonb,
    subtotal NUMERIC NOT NULL DEFAULT 0,
    total_amount NUMERIC NOT NULL DEFAULT 0,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'cancelled')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- Order Items Table
CREATE TABLE IF NOT EXISTS order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT REFERENCES orders(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    price NUMERIC NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 1,
    unit TEXT DEFAULT '১ কেজি'
);

-- Settings Table (for brand assets, slider configurations, etc.)
CREATE TABLE IF NOT EXISTS settings (
    id TEXT PRIMARY KEY,
    logo TEXT,
    banners JSONB DEFAULT '[]'::jsonb,
    config JSONB DEFAULT '{}'::jsonb,
    ids JSONB DEFAULT '[]'::jsonb -- For deleted products/orders sync blacklist
);

-- Uploaded Images (metadata table for backup base64/durable storage file caching)
CREATE TABLE IF NOT EXISTS uploaded_images (
    id TEXT PRIMARY KEY,
    content TEXT, -- Base64 representation (Fallback)
    url TEXT,     -- Supabase Storage Public URL
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- -------------------------------------------------------------
-- 3. ENABLE ROW LEVEL SECURITY (RLS)
-- -------------------------------------------------------------
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploaded_images ENABLE ROW LEVEL SECURITY;

-- -------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- -------------------------------------------------------------

-- --- CATEGORIES POLICIES ---
CREATE POLICY "Allow public read on categories" 
ON categories FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on categories" 
ON categories FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --- PRODUCTS POLICIES ---
CREATE POLICY "Allow public read on products" 
ON products FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on products" 
ON products FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --- ORDERS POLICIES ---
-- Allow public to insert orders (to make a checkout)
CREATE POLICY "Allow public insert on orders" 
ON orders FOR INSERT WITH CHECK (true);

-- Allow public and admins to read orders (using client-side admin-password validation)
CREATE POLICY "Allow all select/read on orders" 
ON orders FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on orders" 
ON orders FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --- ORDER ITEMS POLICIES ---
CREATE POLICY "Allow public insert on order_items" 
ON order_items FOR INSERT WITH CHECK (true);

CREATE POLICY "Allow all select on order_items" 
ON order_items FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on order_items" 
ON order_items FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --- SETTINGS POLICIES ---
CREATE POLICY "Allow public read on settings" 
ON settings FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on settings" 
ON settings FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --- UPLOADED IMAGES POLICIES ---
CREATE POLICY "Allow public read on uploaded_images" 
ON uploaded_images FOR SELECT USING (true);

CREATE POLICY "Allow write/admin on uploaded_images" 
ON uploaded_images FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- -------------------------------------------------------------
-- 5. STORAGE BUCKET CONFIGURATION & POLICIES
-- -------------------------------------------------------------
-- Note: Run these statements to set up a public bucket named 'product-images'
-- if you wish to configure it via the SQL editor. Otherwise, create it in your 
-- Supabase Dashboard under Storage.

INSERT INTO storage.buckets (id, name, public) 
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Storage policies for 'product-images' bucket
CREATE POLICY "Allow public storage select" 
ON storage.objects FOR SELECT 
USING (bucket_id = 'product-images');

CREATE POLICY "Allow public storage insert" 
ON storage.objects FOR INSERT 
WITH CHECK (bucket_id = 'product-images');

CREATE POLICY "Allow public storage update" 
ON storage.objects FOR UPDATE 
USING (bucket_id = 'product-images')
WITH CHECK (bucket_id = 'product-images');

CREATE POLICY "Allow public storage delete" 
ON storage.objects FOR DELETE 
USING (bucket_id = 'product-images');

-- -------------------------------------------------------------
-- 6. PRE-SEED INITIAL CATEGORIES
-- -------------------------------------------------------------
INSERT INTO categories (id, name, name_bangla, name_english, slug, status) VALUES
('honey', 'মধু (Honey)', 'মধু', 'Honey', 'honey', 'active'),
('ghee', 'ঘি (Ghee)', 'ঘি', 'Ghee', 'ghee', 'active'),
('dry_fruits', 'ড্রাই ফ্রুটস (Dry Fruits)', 'ড্রাই ফ্রুটস', 'Dry Fruits', 'dry_fruits', 'active'),
('organic_oil', 'অর্গানিক ওয়েল (Organic Oil)', 'অর্গানিক ওয়েল', 'Organic Oil', 'organic_oil', 'active'),
('spices', 'খাঁটি মশলা (Spices)', 'খাঁটি মশলা', 'Spices', 'spices', 'active')
ON CONFLICT (id) DO NOTHING;

-- -------------------------------------------------------------
-- 7. PRE-SEED INITIAL PRODUCTS
-- -------------------------------------------------------------
INSERT INTO products (id, name, name_bangla, name_english, description, price, sale_price, category, stock, image_url, unit, is_flash_sale, status, variants_list) VALUES
('honey-1', 'সুন্দরবনের খলিশা ফুলের খাঁটি মধু', 'সুন্দরবনের খলিশা ফুলের খাঁটি মধু', 'Sundarban Kholisha Flower Honey', 'সুন্দরবনের প্রাকৃতিক মৌচাক থেকে সরাসরি সংগৃহীত শতভাগ খাঁটি মধু। কোন কৃত্রিম চিনি বা কেমিক্যাল নেই।', 1100, 790, 'honey', 35, 'https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&q=80&w=600', '১ কেজি', true, 'active', '[{"id":"150g","name":"১৫০ গ্রাম","regularPrice":220,"offerPrice":160},{"id":"500g","name":"৫০০ গ্রাম","regularPrice":550,"offerPrice":420},{"id":"1kg","name":"১ কেজি","regularPrice":1100,"offerPrice":790}]'::jsonb),
('honey-2', 'কালিজিরা ফুলের খাঁটি মধু (Kalijira Honey)', 'কালিজিরা ফুলের খাঁটি মধু', 'Pure Black Seed Flower Honey', 'কালিজিরা ফুলের খাঁটি মধু স্বাদে এবং পুষ্টিতে অনন্য। প্রাকৃতিক রোগ প্রতিরোধ ক্ষমতা বাড়াতে অত্যন্ত কার্যকর।', 1250, 950, 'honey', 18, 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&q=80&w=600', '১ কেজি', false, 'active', '[{"id":"150g","name":"১৫০ গ্রাম","regularPrice":250,"offerPrice":195},{"id":"500g","name":"৫০০ গ্রাম","regularPrice":650,"offerPrice":490},{"id":"1kg","name":"১ কেজি","regularPrice":1250,"offerPrice":950}]'::jsonb),
('ghee-1', 'সিরাজগঞ্জের প্রিমিয়াম গাওয়া ঘি (Cow Ghee)', 'সিরাজগঞ্জের প্রিমিয়াম গাওয়া ঘি', 'Sirajganj Premium Cow Ghee', 'খাঁটি দেশী গরুর দুধের সর থেকে ঐতিহ্যবাহী পদ্ধতিতে তৈরি সুগন্ধি গাওয়া ঘি। রান্নার স্বাদ বাড়িয়ে তুলবে শতভাগ।', 1650, 1450, 'ghee', 25, 'https://images.unsplash.com/photo-1549045337-9670178fa23d?auto=format&fit=crop&q=80&w=600', '১ কেজি', true, 'active', '[{"id":"250ml","name":"২৫০ মিলি","regularPrice":450,"offerPrice":390},{"id":"500ml","name":"৫০০ মিলি","regularPrice":850,"offerPrice":750},{"id":"1L","name":"১ লিটার","regularPrice":1650,"offerPrice":1450}]'::jsonb),
('dry_fruits-1', 'প্রিমিয়াম মিক্সড ড্রাই ফ্রুটস (Mixed Dry Fruits)', 'প্রিমিয়াম মিক্সড ড্রাই ফ্রুটস', 'Premium Mixed Dry Fruits', 'কাজুবাদাম, কাঠবাদাম, পেস্তা, কিসমিস, খুবানি, চেরি সহ ১০টিরও বেশি প্রিমিয়াম বাদাম ও ড্রাই ফ্রুটসের পুষ্টিকর মিশ্রণ।', 1350, 1150, 'dry_fruits', 40, 'https://images.unsplash.com/photo-1596511115594-e866a2b8eb51?auto=format&fit=crop&q=80&w=600', '৫০০ গ্রাম', false, 'active', '[{"id":"150g","name":"১৫০ গ্রাম","regularPrice":450,"offerPrice":390},{"id":"500g","name":"৫০০ গ্রাম","regularPrice":1350,"offerPrice":1150}]'::jsonb),
('organic_oil-1', 'কাঠ ঘানিতে ভাঙানো খাঁটি সরিষার তেল', 'কাঠ ঘানিতে ভাঙানো খাঁটি সরিষার তেল', 'Wood-Pressed Pure Mustard Oil', 'সম্পূর্ণ কাঠের ঘানিতে ভাঙানো লাল সরিষার ঝাঁঝালো তেল। কোন প্রকার প্রিজারভেটিভ বা মিনারেল অয়েল ছাড়া তৈরি।', 380, 310, 'organic_oil', 50, 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&q=80&w=600', '১ লিটার', false, 'active', '[{"id":"250ml","name":"২৫০ মিলি","regularPrice":100,"offerPrice":85},{"id":"500ml","name":"৫০০ মিলি","regularPrice":190,"offerPrice":160},{"id":"1L","name":"১ লিটার","regularPrice":380,"offerPrice":310}]'::jsonb),
('spices-1', 'খাঁটি ও তাজা প্রিমিয়াম এলাচ (Premium Cardamom)', 'খাঁটি ও তাজা প্রিমিয়াম এলাচ', 'Premium Fresh Green Cardamom', 'সুগন্ধি ও সতেজ প্রিমিয়াম এলাচ দানাদার। খাবারের স্বাদ ও ঘ্রাণকে রাজকীয় মাত্রায় নিয়ে যায়।', 3200, 2750, 'spices', 15, 'https://images.unsplash.com/photo-1599940824399-b87987ceb72a?auto=format&fit=crop&q=80&w=600', '১ কেজি', false, 'active', '[{"id":"150g","name":"১৫০ গ্রাম","regularPrice":520,"offerPrice":440},{"id":"500g","name":"৫০০ গ্রাম","regularPrice":1600,"offerPrice":1390},{"id":"1kg","name":"১ কেজি","regularPrice":3200,"offerPrice":2750}]'::jsonb)
ON CONFLICT (id) DO NOTHING;
