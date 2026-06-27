import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { PRODUCTS, CATEGORIES } from './src/data';

async function start() {
  const app = express();
  const PORT = 3000;

  // Ensure uploads directory exists
  const uploadsDir = path.join(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  // Ensure default seeded files exist
  const productsJsonPath = path.join(uploadsDir, 'products.json');
  if (!fs.existsSync(productsJsonPath)) {
    fs.writeFileSync(productsJsonPath, JSON.stringify(PRODUCTS, null, 2), 'utf8');
  }

  const categoriesJsonPath = path.join(uploadsDir, 'categories.json');
  if (!fs.existsSync(categoriesJsonPath)) {
    fs.writeFileSync(categoriesJsonPath, JSON.stringify(CATEGORIES, null, 2), 'utf8');
  }

  // Increase payload limit for base64 image uploads (e.g., up to 25MB)
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ limit: '25mb', extended: true }));

  // Fallback GET route: Restore missing images dynamically from Firestore Cloud Backup if container restarts
  app.get('/uploads/:filename', async (req, res, next) => {
    const { filename } = req.params;
    const destPath = path.join(uploadsDir, filename);

    // 1. If physical file exists, serve it immediately with cache-control bypass
    if (fs.existsSync(destPath)) {
      return res.sendFile(destPath, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
          'Pragma': 'no-cache',
          'Expires': '0'
        }
      });
    }

    // 2. If physical file does not exist (container wiped/restarted), retrieve from Supabase Cloud Backup
    try {
      console.log(`[Static Fallback] ${filename} not found on disk. Restoring from Supabase Cloud Backup...`);
      const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://oldkvljldjvtzqolkpqh.supabase.co';
      const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_ne7m9o9-3JZffODzNFan6A_4N-9NtwU';
      const url = `${supabaseUrl}/rest/v1/uploaded_images?id=eq.${encodeURIComponent(filename)}`;
      
      const response = await fetch(url, {
        headers: {
          'apikey': supabaseAnonKey,
          'Authorization': `Bearer ${supabaseAnonKey}`
        }
      });
      if (!response.ok) {
        throw new Error(`Supabase response error state: ${response.status}`);
      }

      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error(`Image ${filename} not found in Supabase uploaded_images table`);
      }

      const rawContent = rows[0]?.content;
      if (!rawContent) {
        throw new Error(`Image content not found in Supabase row`);
      }

      let base64Data = rawContent;
      let contentType = '';

      if (rawContent.startsWith('data:')) {
        const commaIndex = rawContent.indexOf(',');
        if (commaIndex !== -1) {
          const mimePart = rawContent.substring(0, commaIndex);
          base64Data = rawContent.substring(commaIndex + 1);
          const mimeMatch = mimePart.match(/data:([^;]+);base64/);
          if (mimeMatch) {
            contentType = mimeMatch[1];
          }
        }
      }

      if (!contentType) {
        const ext = path.extname(filename).toLowerCase();
        if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
        else if (ext === '.png') contentType = 'image/png';
        else if (ext === '.webp') contentType = 'image/webp';
        else if (ext === '.gif') contentType = 'image/gif';
        else contentType = 'application/octet-stream';
      }

      const buffer = Buffer.from(base64Data, 'base64');

      // Write-back cache locally so subsequent reads don't call the network
      try {
        fs.writeFileSync(destPath, buffer);
        console.log(`[Static Fallback] Successfully restored and cached ${filename} locally.`);
      } catch (writeErr) {
        console.error(`[Static Fallback] Failed to write-back restored image to local disk:`, writeErr);
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.send(buffer);

    } catch (err: any) {
      console.warn(`[Static Fallback] Dynamic recovery skipped for ${filename}: ${err.message}`);
      return next();
    }
  });

  // Serve uploaded assets statically (with no-cache headers to prevent stale image caching)
  app.use('/uploads', express.static(uploadsDir, {
    etag: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }));

  // Admin authentication middleware (matching secret admin token)
  const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || authHeader !== 'Bearer admin123') {
      res.status(401).json({ error: 'Unauthorized: Admin authentication required.' });
      return;
    }
    next();
  };

  // API Route: Upload Image (Logo or Banner)
  app.post('/api/upload', requireAdmin, async (req, res) => {
    try {
      const { file, filename } = req.body;
      if (!file || !filename) {
        res.status(400).json({ error: 'Missing file content or filename.' });
        return;
      }

      // Parse data URI to extract base64 bytes and MIME type using high-performance substring parsing
      let base64Data = file;
      let contentType = '';
      if (typeof file === 'string' && file.startsWith('data:')) {
        const commaIndex = file.indexOf(',');
        if (commaIndex !== -1) {
          const mimePart = file.substring(0, commaIndex);
          base64Data = file.substring(commaIndex + 1);
          const mimeMatch = mimePart.match(/data:([^;]+);base64/);
          if (mimeMatch) {
            contentType = mimeMatch[1];
          }
        }
      }

      // Supported MIME image types
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
      if (contentType && !allowedTypes.includes(contentType)) {
        res.status(400).json({ error: 'Invalid file type. Only JPG, PNG, and WEBP files are allowed.' });
        return;
      }

      const buffer = Buffer.from(base64Data, 'base64');
      
      // Global 15MB file limit size
      const maxSizeBytes = 15 * 1024 * 1024;
      if (buffer.length > maxSizeBytes) {
        res.status(400).json({ error: 'File size exceeds the 15MB safety limit.' });
        return;
      }

      // Generate sanitized unique file name
      const ext = path.extname(filename) || '.' + (contentType ? contentType.split('/')[1] : 'png');
      const baseName = path.basename(filename, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeFilename = `${baseName}_${Date.now()}${ext}`;
      const destPath = path.join(uploadsDir, safeFilename);

      // Sync write block
      fs.writeFileSync(destPath, buffer);

      res.json({ url: `/uploads/${safeFilename}` });
    } catch (err: any) {
      console.error('File upload API error:', err);
      res.status(500).json({ error: 'Failed to upload: ' + err.message });
    }
  });

  // API Route: Delete Image
  app.delete('/api/delete', requireAdmin, async (req, res) => {
    try {
      const { filepath } = req.body;
      if (!filepath) {
        res.status(400).json({ error: 'File path argument is required.' });
        return;
      }

      // Resolve and check trajectory to prevent directory traversal exploits
      const normalizedPath = filepath.startsWith('/') ? filepath.slice(1) : filepath;
      const resolvedPath = path.resolve(process.cwd(), normalizedPath);
      
      if (!resolvedPath.startsWith(uploadsDir)) {
        res.status(403).json({ error: 'Access denied: Operations outside allowed uploads path are prohibited.' });
        return;
      }

      if (fs.existsSync(resolvedPath)) {
        fs.unlinkSync(resolvedPath);
        res.json({ success: true, message: 'Image deleted from disk successfully.' });
      } else {
        res.status(404).json({ error: 'Image file does not exist on disk.' });
      }
    } catch (err: any) {
      console.error('File delete API error:', err);
      res.status(500).json({ error: 'Delete failed: ' + err.message });
    }
  });

  // API Route: Get Brand Assets (Local copy fallback)
  app.get('/api/brand-assets', async (req, res) => {
    try {
      const brandJsonPath = path.join(uploadsDir, 'brand_assets.json');
      if (fs.existsSync(brandJsonPath)) {
        const fileContent = fs.readFileSync(brandJsonPath, 'utf8');
        res.json(JSON.parse(fileContent));
      } else {
        res.json({ id: 'brand_assets', logo: '', banners: [] });
      }
    } catch (err: any) {
      console.error('Get brand assets error:', err);
      res.status(500).json({ error: 'Failed to retrieve brand assets: ' + err.message });
    }
  });

  // API Route: Save Brand Assets (Local copy fallback)
  app.post('/api/brand-assets', requireAdmin, async (req, res) => {
    try {
      const { id, logo, banners } = req.body;
      const brandJsonPath = path.join(uploadsDir, 'brand_assets.json');
      
      const config = {
        id: id || 'brand_assets',
        logo: logo || '',
        banners: banners || []
      };

      fs.writeFileSync(brandJsonPath, JSON.stringify(config, null, 2), 'utf8');
      res.json({ success: true, data: config });
    } catch (err: any) {
      console.error('Save brand assets error:', err);
      res.status(500).json({ error: 'Failed to save brand assets: ' + err.message });
    }
  });

  // API Route: Get Configuration Settings (Local copy fallback)
  app.get('/api/settings', async (req, res) => {
    try {
      const settingsJsonPath = path.join(uploadsDir, 'settings.json');
      if (fs.existsSync(settingsJsonPath)) {
        const fileContent = fs.readFileSync(settingsJsonPath, 'utf8');
        res.json(JSON.parse(fileContent));
      } else {
        res.json({
          merchantBkash: '01823948576',
          merchantNagad: '01712039485',
          deliveryInsideDhaka: 80,
          deliveryOutsideDhaka: 150,
          vatPercent: 0,
          lowStockThreshold: 5,
          autoHideOutOfStock: false,
          pushNotificationAlert: true
        });
      }
    } catch (err: any) {
      console.error('Get settings error:', err);
      res.status(500).json({ error: 'Failed to retrieve configuration settings: ' + err.message });
    }
  });

  // API Route: Save Configuration Settings (Local copy fallback)
  app.post('/api/settings', async (req, res) => {
    try {
      const settingsConfig = req.body;
      const settingsJsonPath = path.join(uploadsDir, 'settings.json');
      fs.writeFileSync(settingsJsonPath, JSON.stringify(settingsConfig, null, 2), 'utf8');
      res.json({ success: true, data: settingsConfig });
    } catch (err: any) {
      console.error('Save settings error:', err);
      res.status(500).json({ error: 'Failed to save configuration settings: ' + err.message });
    }
  });

  // API Route: Get Blacklisted (Deleted) Product IDs (Disk fallback)
  app.get('/api/deleted-products', async (req, res) => {
    try {
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      if (fs.existsSync(delPath)) {
        const fileContent = fs.readFileSync(delPath, 'utf8');
        res.json(JSON.parse(fileContent));
      } else {
        res.json([]);
      }
    } catch (err: any) {
      console.error('Get deleted products error:', err);
      res.status(500).json({ error: 'Failed to retrieve deleted products: ' + err.message });
    }
  });

  // API Route: Save Blacklisted (Deleted) Product ID (Disk fallback)
  app.post('/api/deleted-products', requireAdmin, async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        res.status(400).json({ error: 'Product ID is required.' });
        return;
      }
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      let ids: string[] = [];
      if (fs.existsSync(delPath)) {
        ids = JSON.parse(fs.readFileSync(delPath, 'utf8'));
      }
      if (!ids.includes(id)) {
        ids.push(id);
        fs.writeFileSync(delPath, JSON.stringify(ids, null, 2), 'utf8');
      }
      res.json({ success: true, count: ids.length });
    } catch (err: any) {
      console.error('Save deleted product error:', err);
      res.status(500).json({ error: 'Failed to save: ' + err.message });
    }
  });

  // API Route: Remove Blacklisted (Deleted) Product ID (Restoring a product)
  app.delete('/api/deleted-products/:id', requireAdmin, async (req, res) => {
    try {
      const productId = req.params.id;
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      if (fs.existsSync(delPath)) {
        let ids: string[] = JSON.parse(fs.readFileSync(delPath, 'utf8'));
        if (ids.includes(productId)) {
          ids = ids.filter(x => x !== productId);
          fs.writeFileSync(delPath, JSON.stringify(ids, null, 2), 'utf8');
        }
        res.json({ success: true, count: ids.length });
      } else {
        res.json({ success: true, count: 0 });
      }
    } catch (err: any) {
      console.error('Remove blacklisted product error:', err);
      res.status(500).json({ error: 'Failed to remove: ' + err.message });
    }
  });

  // API Route: Get Seed Status
  app.get('/api/seed-status', async (req, res) => {
    try {
      const seedPath = path.join(uploadsDir, 'has_seeded.json');
      if (fs.existsSync(seedPath)) {
        const fileContent = fs.readFileSync(seedPath, 'utf8');
        res.json(JSON.parse(fileContent));
      } else {
        res.json({ seeded: false });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Save Seed Status
  app.post('/api/seed-status', async (req, res) => {
    try {
      const seedPath = path.join(uploadsDir, 'has_seeded.json');
      fs.writeFileSync(seedPath, JSON.stringify({ seeded: true }, null, 2), 'utf8');
      res.json({ success: true, seeded: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Get Custom/Saved products (Disk fallback)
  app.get(['/api/products', '/products'], async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const productsPath = path.join(uploadsDir, 'products.json');
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      let deletedIds: string[] = [];
      if (fs.existsSync(delPath)) {
        try {
          deletedIds = JSON.parse(fs.readFileSync(delPath, 'utf8'));
        } catch (_) {}
      }
      if (fs.existsSync(productsPath)) {
        const fileContent = fs.readFileSync(productsPath, 'utf8');
        let products: any[] = JSON.parse(fileContent);
        if (Array.isArray(products) && Array.isArray(deletedIds) && deletedIds.length > 0) {
          products = products.filter((p: any) => p && p.id && !deletedIds.includes(p.id));
        }
        res.json(products);
      } else {
        res.json([]);
      }
    } catch (err: any) {
      console.error('Get products error:', err);
      res.status(500).json({ error: 'Failed to retrieve products: ' + err.message });
    }
  });

  // API Route: Get a single product details
  app.get(['/api/products/:id', '/products/:id'], async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const productId = req.params.id;
      const productsPath = path.join(uploadsDir, 'products.json');
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      let deletedIds: string[] = [];
      if (fs.existsSync(delPath)) {
        try {
          deletedIds = JSON.parse(fs.readFileSync(delPath, 'utf8'));
        } catch (_) {}
      }
      if (deletedIds.includes(productId)) {
        res.status(404).json({ error: 'Product not found (deleted).' });
        return;
      }
      if (fs.existsSync(productsPath)) {
        const fileContent = fs.readFileSync(productsPath, 'utf8');
        const products: any[] = JSON.parse(fileContent);
        const product = products.find((p: any) => p && p.id === productId);
        if (product) {
          res.json(product);
        } else {
          res.status(404).json({ error: 'Product not found.' });
        }
      } else {
        res.status(404).json({ error: 'Product database file not found.' });
      }
    } catch (err: any) {
      console.error('Get single product error:', err);
      res.status(500).json({ error: 'Failed to retrieve product: ' + err.message });
    }
  });

  // API Route: Save/Update a Product (Disk fallback) with comprehensive validation
  app.post(['/api/products', '/products'], requireAdmin, async (req, res) => {
    try {
      const product = req.body;
      if (!product) {
        res.status(400).json({ error: 'Product details are required.' });
        return;
      }
      
      const validationErrors: string[] = [];
      if (!product.id) {
        product.id = 'prod-' + Date.now();
      }
      
      const finalBangla = String(product.nameBangla || '').trim();
      const finalEnglish = String(product.nameEnglish || '').trim();
      
      if (!finalBangla && !finalEnglish) {
        validationErrors.push("Product name in either Bangla or English is required.");
      }
      if (!product.category || typeof product.category !== 'string' || !product.category.trim()) {
        validationErrors.push("Category code is required.");
      }
      if (product.regularPrice === undefined || isNaN(Number(product.regularPrice)) || Number(product.regularPrice) <= 0) {
        validationErrors.push("Regular price must be a dynamic number greater than 0.");
      }
      if (product.offerPrice === undefined || isNaN(Number(product.offerPrice)) || Number(product.offerPrice) < 0) {
        validationErrors.push("Offer price must be a non-negative number.");
      }
      if (product.stock === undefined || isNaN(Number(product.stock)) || Number(product.stock) < 0) {
        validationErrors.push("Stock amount must be a non-negative number.");
      }

      if (validationErrors.length > 0) {
        res.status(400).json({ error: "Validation failed: " + validationErrors.join(" ") });
        return;
      }

      const productsPath = path.join(uploadsDir, 'products.json');
      let products: any[] = [];
      if (fs.existsSync(productsPath)) {
        products = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
      }
      // Overwrite if exists, otherwise push
      products = products.filter((p: any) => p.id !== product.id);
      products.unshift(product);
      fs.writeFileSync(productsPath, JSON.stringify(products, null, 2), 'utf8');
      res.json({ success: true, count: products.length, product });
    } catch (err: any) {
      console.error('Save product error:', err);
      res.status(500).json({ error: 'Failed to save product: ' + err.message });
    }
  });

  // API Route: Put/Update a Product (Disk fallback)
  app.put(['/api/products/:id', '/products/:id'], requireAdmin, async (req, res) => {
    try {
      const productId = req.params.id;
      const updatedFields = req.body;
      if (!updatedFields) {
        res.status(400).json({ error: 'Valid payload is required.' });
        return;
      }
      const productsPath = path.join(uploadsDir, 'products.json');
      let products: any[] = [];
      if (fs.existsSync(productsPath)) {
        products = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
      }
      const productIndex = products.findIndex((p: any) => p && p.id === productId);
      if (productIndex !== -1) {
        const finalProd = { ...products[productIndex], ...updatedFields, id: productId };
        products[productIndex] = finalProd;
        fs.writeFileSync(productsPath, JSON.stringify(products, null, 2), 'utf8');
        res.json({ success: true, product: finalProd });
      } else {
        const finalProd = { ...updatedFields, id: productId };
        products.unshift(finalProd);
        fs.writeFileSync(productsPath, JSON.stringify(products, null, 2), 'utf8');
        res.json({ success: true, product: finalProd });
      }
    } catch (err: any) {
      console.error('Update single product error:', err);
      res.status(500).json({ error: 'Failed to update product: ' + err.message });
    }
  });

  // API Route: Delete a Product (Disk fallback)
  app.delete(['/api/products/:id', '/products/:id'], requireAdmin, async (req, res) => {
    try {
      const productId = req.params.id;
      const productsPath = path.join(uploadsDir, 'products.json');
      let count = 0;
      if (fs.existsSync(productsPath)) {
        let products: any[] = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
        products = products.filter((p: any) => p.id !== productId);
        fs.writeFileSync(productsPath, JSON.stringify(products, null, 2), 'utf8');
        count = products.length;
      }
      
      // Also add to blacklisted deleted product IDs
      const delPath = path.join(uploadsDir, 'deleted_product_ids.json');
      let deletedIds: string[] = [];
      if (fs.existsSync(delPath)) {
        try {
          deletedIds = JSON.parse(fs.readFileSync(delPath, 'utf8'));
        } catch (_) {}
      }
      if (!deletedIds.includes(productId)) {
        deletedIds.push(productId);
        fs.writeFileSync(delPath, JSON.stringify(deletedIds, null, 2), 'utf8');
      }

      res.json({ success: true, count });
    } catch (err: any) {
      console.error('Delete product error:', err);
      res.status(500).json({ error: 'Failed to delete product: ' + err.message });
    }
  });

  // API Route: Delete All Products (Disk fallback)
  app.delete(['/api/products', '/products'], requireAdmin, async (req, res) => {
    try {
      const productsPath = path.join(uploadsDir, 'products.json');
      fs.writeFileSync(productsPath, JSON.stringify([], null, 2), 'utf8');
      res.json({ success: true, count: 0 });
    } catch (err: any) {
      console.error('Delete all products error:', err);
      res.status(500).json({ error: 'Failed to delete all products: ' + err.message });
    }
  });

  // API Route: Bulk Set/Overwrite All Products (Disk fallback)
  app.put(['/api/products/bulk', '/products/bulk'], requireAdmin, async (req, res) => {
    try {
      const productsList = req.body;
      if (!Array.isArray(productsList)) {
        res.status(400).json({ error: 'Body must be an array of products' });
        return;
      }
      const productsPath = path.join(uploadsDir, 'products.json');
      fs.writeFileSync(productsPath, JSON.stringify(productsList, null, 2), 'utf8');
      res.json({ success: true, count: productsList.length });
    } catch (err: any) {
      console.error('Bulk override products error:', err);
      res.status(500).json({ error: 'Failed to bulk-write products: ' + err.message });
    }
  });

  // API Route: Get Saved Orders (Disk fallback)
  app.get('/api/orders', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const ordersPath = path.join(uploadsDir, 'orders.json');
      if (fs.existsSync(ordersPath)) {
        const fileContent = fs.readFileSync(ordersPath, 'utf8');
        res.json(JSON.parse(fileContent));
      } else {
        res.json([]);
      }
    } catch (err: any) {
      console.error('Get orders error:', err);
      res.status(500).json({ error: 'Failed to retrieve orders: ' + err.message });
    }
  });

  // API Route: Save/Update an Order (Disk fallback)
  app.post('/api/orders', async (req, res) => {
    try {
      const order = req.body;
      if (!order || !order.id) {
        res.status(400).json({ error: 'Valid order with ID is required.' });
        return;
      }
      const ordersPath = path.join(uploadsDir, 'orders.json');
      let orders: any[] = [];
      if (fs.existsSync(ordersPath)) {
        orders = JSON.parse(fs.readFileSync(ordersPath, 'utf8'));
      }
      orders = orders.filter((o: any) => o.id !== order.id);
      orders.unshift(order);
      fs.writeFileSync(ordersPath, JSON.stringify(orders, null, 2), 'utf8');
      res.json({ success: true, count: orders.length });
    } catch (err: any) {
      console.error('Save order error:', err);
      res.status(500).json({ error: 'Failed to save order: ' + err.message });
    }
  });

  // API Route: Bulk Set/Overwrite All Orders (Disk fallback)
  app.put('/api/orders/bulk', requireAdmin, async (req, res) => {
    try {
      const ordersList = req.body;
      if (!Array.isArray(ordersList)) {
        res.status(400).json({ error: 'Body must be an array of orders' });
        return;
      }
      const ordersPath = path.join(uploadsDir, 'orders.json');
      fs.writeFileSync(ordersPath, JSON.stringify(ordersList, null, 2), 'utf8');
      res.json({ success: true, count: ordersList.length });
    } catch (err: any) {
      console.error('Bulk override orders error:', err);
      res.status(500).json({ error: 'Failed to bulk-write orders: ' + err.message });
    }
  });

  // API Route: Delete an Order (Disk fallback)
  app.delete('/api/orders/:id', async (req, res) => {
    try {
      const orderId = req.params.id;
      const ordersPath = path.join(uploadsDir, 'orders.json');
      if (fs.existsSync(ordersPath)) {
        let orders: any[] = JSON.parse(fs.readFileSync(ordersPath, 'utf8'));
        orders = orders.filter((o: any) => o.id !== orderId);
        fs.writeFileSync(ordersPath, JSON.stringify(orders, null, 2), 'utf8');
        res.json({ success: true, count: orders.length });
      } else {
        res.json({ success: true, count: 0 });
      }
    } catch (err: any) {
      console.error('Delete order error:', err);
      res.status(500).json({ error: 'Failed to delete order: ' + err.message });
    }
  });

  // Generic helper for JSON file handling on disk fallback
  const getCmsData = (filename: string, defaultData: any[] = []): any[] => {
    const filePath = path.join(uploadsDir, filename);
    if (fs.existsSync(filePath)) {
      try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch (e) {
        console.error(`Error reading ${filename}:`, e);
      }
    }
    return defaultData;
  };

  const saveCmsData = (filename: string, data: any[]) => {
    const filePath = path.join(uploadsDir, filename);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  };

  // CMS API: Pages
  app.get('/api/pages', (req, res) => {
    res.json(getCmsData('pages.json'));
  });
  app.post('/api/pages', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('pages.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('pages.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/pages/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('pages.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('pages.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Posts
  app.get('/api/posts', (req, res) => {
    res.json(getCmsData('posts.json'));
  });
  app.post('/api/posts', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('posts.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('posts.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/posts/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('posts.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('posts.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Media Metadata
  app.get('/api/media', (req, res) => {
    res.json(getCmsData('media.json'));
  });
  app.post('/api/media', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('media.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('media.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/media/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('media.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('media.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Forms
  app.get('/api/forms', (req, res) => {
    res.json(getCmsData('forms.json'));
  });
  app.post('/api/forms', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('forms.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('forms.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/forms/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('forms.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('forms.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Leads
  app.get('/api/leads', (req, res) => {
    res.json(getCmsData('leads.json'));
  });
  app.post('/api/leads', (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('leads.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('leads.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/leads/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('leads.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('leads.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Galleries
  app.get('/api/galleries', (req, res) => {
    res.json(getCmsData('galleries.json'));
  });
  app.post('/api/galleries', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('galleries.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('galleries.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/galleries/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('galleries.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('galleries.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Menus
  app.get('/api/menus', (req, res) => {
    res.json(getCmsData('menus.json'));
  });
  app.post('/api/menus', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('menus.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('menus.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/menus/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('menus.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('menus.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Vendors
  app.get('/api/vendors', (req, res) => {
    res.json(getCmsData('vendors.json'));
  });
  app.post('/api/vendors', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('vendors.json');
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('vendors.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/vendors/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('vendors.json');
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('vendors.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // CMS API: Categories
  app.get('/api/categories', (req, res) => {
    res.json(getCmsData('categories.json', CATEGORIES));
  });
  app.post('/api/categories', requireAdmin, (req, res) => {
    try {
      const item = req.body;
      let list = getCmsData('categories.json', CATEGORIES);
      list = list.filter((p: any) => p.id !== item.id);
      list.unshift(item);
      saveCmsData('categories.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
  app.delete('/api/categories/:id', requireAdmin, (req, res) => {
    try {
      let list = getCmsData('categories.json', CATEGORIES);
      list = list.filter((p: any) => p.id !== req.params.id);
      saveCmsData('categories.json', list);
      res.json({ success: true, count: list.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Initialize express client engine: Vite under development / dist under production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    
    // Serve static files with proper no-cache for index.html / standard caching for hashed bundles
    app.use(express.static(distPath, {
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        } else {
          // Serve compiled hashed JS/CSS assets with cache allowed since they are hash-versioned
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    }));

    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bishuddho Bazar Server running on http://localhost:${PORT}`);
  });
}

start().catch(err => {
  console.error('Express boot process failed:', err);
});
