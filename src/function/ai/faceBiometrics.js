import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';

const require = createRequire(import.meta.url);

// Monkey-patch Module._load to map '@tensorflow/tfjs-node' to pure JS '@tensorflow/tfjs'
// This ensures 100% compatibility with Next.js and Vercel Serverless (zero native C++ build tools required)
if (!global._tfjsNodePatched) {
    global._tfjsNodePatched = true;
    const Module = require('module');
    const origLoad = Module._load;
    Module._load = function (req, ...args) {
        if (req === '@tensorflow/tfjs-node') {
            return require('@tensorflow/tfjs');
        }
        return origLoad.call(this, req, ...args);
    };
}

const faceapi = require('@vladmandic/face-api');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');

let modelsLoaded = false;
let modelLoadingPromise = null;

/**
 * Khởi tạo & nạp trọng số mô hình sinh trắc học vào bộ nhớ (Singleton)
 */
export async function ensureBiometricsReady() {
    if (modelsLoaded) return;
    if (modelLoadingPromise) return modelLoadingPromise;

    modelLoadingPromise = (async () => {
        try {
            const modelPath = path.join(process.cwd(), 'public', 'models', 'face-recognition');
            await faceapi.nets.ssdMobilenetv1.loadFromDisk(modelPath);
            await faceapi.nets.faceLandmark68Net.loadFromDisk(modelPath);
            await faceapi.nets.faceRecognitionNet.loadFromDisk(modelPath);
            modelsLoaded = true;
        } catch (err) {
            modelLoadingPromise = null;
            throw err;
        }
    })();

    return modelLoadingPromise;
}

/**
 * Chuyển đổi Buffer ảnh (JPEG hoặc PNG) thành TensorFlow 3D RGB Tensor
 */
export function bufferToTensor(buffer) {
    if (!buffer || buffer.length < 10) return null;
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
    let decoded;
    try {
        decoded = isPng ? PNG.sync.read(buffer) : jpeg.decode(buffer, { useTArray: true });
    } catch {
        return null;
    }

    const { width, height, data } = decoded;
    const numPixels = width * height;
    const values = new Int32Array(numPixels * 3);
    for (let i = 0; i < numPixels; i++) {
        values[i * 3 + 0] = data[i * 4 + 0];
        values[i * 3 + 1] = data[i * 4 + 1];
        values[i * 3 + 2] = data[i * 4 + 2];
    }
    return faceapi.tf.tensor3d(values, [height, width, 3], 'int32');
}

/**
 * Tính khoảng cách hình học Euclid giữa 2 vector đặc trưng 128 chiều
 */
export function euclideanDistance(v1, v2) {
    if (!v1 || !v2 || v1.length !== v2.length) return 999;
    let sum = 0;
    for (let i = 0; i < v1.length; i++) {
        const diff = v1[i] - v2[i];
        sum += diff * diff;
    }
    return Math.sqrt(sum);
}

/**
 * Tải thumbnail độ phân giải 800px từ Google Drive hoặc đọc file local
 */
export async function fetchMediaBuffer(fileIdOrPath) {
    if (!fileIdOrPath || typeof fileIdOrPath !== 'string') return null;

    // File nội bộ trong thư mục public
    if (fileIdOrPath.startsWith('/')) {
        const fullPath = path.join(process.cwd(), 'public', fileIdOrPath);
        if (fs.existsSync(fullPath)) {
            return fs.readFileSync(fullPath);
        }
    }

    // Google Drive File ID (hỗ trợ cả ảnh và video thông qua keyframe thumbnail w512 tối ưu tốc độ)
    const urls = [
        `https://drive.google.com/thumbnail?id=${fileIdOrPath}&sz=w512`,
        `https://lh3.googleusercontent.com/d/${fileIdOrPath}=w512`
    ];

    for (const url of urls) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 7000);
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeout);
            if (res.ok) {
                const arrayBuffer = await res.arrayBuffer();
                if (arrayBuffer.byteLength > 1000) {
                    return Buffer.from(arrayBuffer);
                }
            }
        } catch {}
    }

    return null;
}

/**
 * Trích xuất vector đặc trưng 128 chiều của khuôn mặt lớn nhất từ Buffer ảnh
 */
export async function extractFaceDescriptorFromBuffer(buffer) {
    if (!buffer || buffer.length < 10) return [];
    try {
        await ensureBiometricsReady();
        const tensor = bufferToTensor(buffer);
        if (!tensor) return [];

        let detections = [];
        try {
            detections = await faceapi
                .detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 }))
                .withFaceLandmarks()
                .withFaceDescriptors();
        } finally {
            tensor.dispose();
        }

        if (!detections || detections.length === 0) return [];

        let primary = detections[0];
        let maxArea = primary.detection.box.width * primary.detection.box.height;
        for (let i = 1; i < detections.length; i++) {
            const area = detections[i].detection.box.width * detections[i].detection.box.height;
            if (area > maxArea) {
                maxArea = area;
                primary = detections[i];
            }
        }

        return primary?.descriptor ? Array.from(primary.descriptor) : [];
    } catch (err) {
        console.warn('[FaceBiometrics] Lỗi trích xuất faceDescriptor từ buffer:', err.message);
        return [];
    }
}

/**
 * CỔNG KIỂM SOÁT KÉP (Biometric & Quality Gate):
 * 1. Cổng 1 (Quality Gate): Phát hiện khuôn mặt rõ nét, loại bỏ ảnh mờ/lưng/sa bàn/linh kiện (isRejected = true).
 * 2. Cổng 2 (Identity Gate): So khớp Euclid với danh sách học viên đăng ký (ngưỡng d <= 0.40).
 */
export async function scanMediaBiometrics({ fileId, rawBuffer, fileName, enrolledStudents = [], threshold = 0.40 }) {
    await ensureBiometricsReady();

    const buffer = rawBuffer || (await fetchMediaBuffer(fileId));
    if (!buffer) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Không thể tải tệp hình ảnh/video từ Drive',
            aiScanned: true
        };
    }

    const tensor = bufferToTensor(buffer);
    if (!tensor) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Định dạng hình ảnh không hợp lệ',
            aiScanned: true
        };
    }

    // CỔNG 1: Phát hiện khuôn mặt
    let detections = [];
    try {
        detections = await faceapi
            .detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 }))
            .withFaceLandmarks()
            .withFaceDescriptors();
    } catch (err) {
        tensor.dispose();
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: `Lỗi quét khuôn mặt: ${err.message}`,
            aiScanned: true
        };
    } finally {
        tensor.dispose();
    }

    // Không phát hiện được khuôn mặt rõ ràng nào -> LOẠI BỎ HẲN (Ảnh linh kiện, chụp sa bàn, quay lưng)
    if (!detections || detections.length === 0) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Ảnh/video không rõ khuôn mặt (chụp linh kiện robot, sa bàn hoặc quay lưng)',
            aiScanned: true
        };
    }

    // CỔNG 2: So khớp sinh trắc học với học viên trong lớp
    const matchedStudentIds = new Set();
    const studentsWithEmbeddings = enrolledStudents.filter(s => Array.isArray(s.faceDescriptor) && s.faceDescriptor.length === 128);

    for (const detection of detections) {
        // Bỏ qua mặt quá nhỏ (xa tít hậu cảnh, < 24px trên w512)
        if (detection.detection.box.width < 24 || detection.detection.box.height < 24) {
            continue;
        }

        let bestMatch = null;
        let minDistance = 999;
        let secondMinDistance = 999;

        for (const stu of studentsWithEmbeddings) {
            const dist = euclideanDistance(detection.descriptor, stu.faceDescriptor);
            if (dist < minDistance) {
                secondMinDistance = minDistance;
                minDistance = dist;
                bestMatch = stu;
            } else if (dist < secondMinDistance) {
                secondMinDistance = dist;
            }
        }

        // Cổng kiểm soát độ nhập nhằng 2 tầng (Ambiguity Margin Gate):
        // - Tầng 1 (chính diện): d <= 0.40 và tách biệt >= 0.035 khi d > 0.34
        // - Tầng 2 (góc nghiêng/cúi đầu lắp ráp): 0.40 < d <= 0.46 chỉ nhận khi tách biệt rõ >= 0.045
        const margin = secondMinDistance - minDistance;
        const passStrict = minDistance <= threshold && !(minDistance > 0.34 && margin < 0.035);
        const passAngled = minDistance > threshold && minDistance <= 0.46 && margin >= 0.045;

        if (bestMatch && (passStrict || passAngled)) {
            matchedStudentIds.add(bestMatch.ID);
        }
    }

    // Nếu có khuôn mặt nhưng không phải của học viên trong lớp (giáo viên, khách mời...)
    if (matchedStudentIds.size === 0) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Khuôn mặt trong ảnh/video không khớp với bất kỳ học viên nào trong lớp',
            aiScanned: true
        };
    }

    // Nhận diện thành công 1 hoặc nhiều học sinh
    return {
        isRejected: false,
        taggedStudentIds: Array.from(matchedStudentIds),
        confidence: 0.95,
        aiScanned: true
    };
}

function getPersistentFaceWorker() {
    if (globalThis.__sysAirFaceWorker) {
        return globalThis.__sysAirFaceWorker;
    }

    const workerPath = path.join(process.cwd(), 'scripts', 'faceScanWorker.cjs');
    if (!fs.existsSync(workerPath)) {
        return null;
    }

    const pending = new Map();
    const worker = new Worker(workerPath);

    worker.on('message', (msg) => {
        const entry = pending.get(msg?.jobId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(msg.jobId);
        if (msg.ok) {
            entry.resolve(msg.result);
        } else {
            entry.reject(new Error(msg.error || 'Worker scan failed'));
        }
    });

    const resetWorker = (reason) => {
        if (globalThis.__sysAirFaceWorker?.worker === worker) {
            globalThis.__sysAirFaceWorker = null;
        }
        for (const [, entry] of pending) {
            clearTimeout(entry.timer);
            entry.reject(new Error(reason));
        }
        pending.clear();
    };

    worker.on('error', (err) => resetWorker(err?.message || 'Face worker error'));
    worker.on('exit', (code) => {
        if (code !== 0) resetWorker(`Face worker exited with code ${code}`);
        else if (globalThis.__sysAirFaceWorker?.worker === worker) {
            globalThis.__sysAirFaceWorker = null;
        }
    });

    const handle = { worker, pending, nextId: 1 };
    globalThis.__sysAirFaceWorker = handle;
    return handle;
}

/**
 * Quét khuôn mặt trên Worker Thread riêng biệt để KHÔNG làm treo Main Thread của Next.js
 */
export async function scanMediaBiometricsInWorker({ fileId, rawBuffer = null, fileName = '', enrolledStudents = [], threshold = 0.40 }) {
    if (rawBuffer) {
        return scanMediaBiometrics({ fileId, rawBuffer, fileName, enrolledStudents, threshold });
    }

    const handle = getPersistentFaceWorker();
    if (!handle) {
        return scanMediaBiometrics({ fileId, rawBuffer, fileName, enrolledStudents, threshold });
    }

    const slimStudents = enrolledStudents
        .filter((s) => Array.isArray(s.faceDescriptor) && s.faceDescriptor.length === 128)
        .map((s) => ({ ID: String(s.ID), faceDescriptor: s.faceDescriptor }));

    const jobId = handle.nextId++;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            handle.pending.delete(jobId);
            resolve({
                isRejected: true,
                taggedStudentIds: [],
                reason: 'Quá thời gian quét khuôn mặt cho tệp này',
                aiScanned: true
            });
        }, 45000);

        handle.pending.set(jobId, { resolve, reject, timer });
        handle.worker.postMessage({
            jobId,
            fileId,
            enrolledStudents: slimStudents,
            threshold
        });
    }).catch((err) => {
        console.warn(`[FaceWorker] Lỗi quét ${fileName || fileId}:`, err.message);
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: err.message,
            aiScanned: true
        };
    });
}

