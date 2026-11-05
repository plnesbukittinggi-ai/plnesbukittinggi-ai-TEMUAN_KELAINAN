import { GoogleGenAI } from '@google/genai';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { data } = req.body || {};
    if (!data || !Array.isArray(data) || data.length === 0) {
      return res.json({ insight: 'Tidak ada data temuan untuk dianalisis.' });
    }

    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) {
      return res.json({
        insight: 'Layanan analisis cerdas membutuhkan konfigurasi GEMINI_API_KEY di server.',
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const summary: Record<string, { total: number; done: number }> = {};
    for (const curr of data) {
      const key = curr.ulp || 'Tanpa Unit';
      if (!summary[key]) {
        summary[key] = { total: 0, done: 0 };
      }
      summary[key].total++;
      if (curr.status === 'SUDAH EKSEKUSI') {
        summary[key].done++;
      }
    }

    const prompt = `Lakukan analisis data pemeliharaan jaringan listrik berikut dan berikan ringkasan singkat (maksimal 3 kalimat) dalam Bahasa Indonesia yang profesional dan jelas:
Total Temuan: ${data.length}
Rincian per ULP: ${JSON.stringify(summary)}
Tentukan unit mana yang kinerjanya paling rendah (temuan belum selesai terbanyak) dan berikan saran perbaikan singkat.`;

    let responseText = '';
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: prompt,
      });
      responseText = response.text || '';
    } catch {
      const fallbackResponse = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: prompt,
      });
      responseText = fallbackResponse.text || '';
    }

    return res.json({ insight: responseText || 'Analisis data berhasil dilakukan.' });
  } catch (error: any) {
    const msg = error?.status === 429 || error?.code === 429
      ? '⚠️ Batas penggunaan API Gemini tercapai. Mohon tunggu beberapa saat.'
      : 'Analisis cerdas sementara tidak tersedia.';
    return res.json({ insight: msg });
  }
}
