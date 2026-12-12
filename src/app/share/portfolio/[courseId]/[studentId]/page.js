'use client';

import React, { useState, useEffect, use } from 'react';
import Link from 'next/link';
import {
    ArrowLeft,
    Award,
    Calendar,
    CheckCircle2,
    Copy,
    Check,
    Download,
    Printer,
    Play,
    X,
    BookOpen,
    User,
    MapPin,
    Video,
    Image as ImageIcon
} from 'lucide-react';
import { driveImage } from '@/function';
import ZaloBrowserGuard from '@/components/ui/ZaloBrowserGuard';

const SKILL_DEFINITIONS = [
    { key: 'Tư duy Thuật toán & Logic', shortLabel: 'Logic' },
    { key: 'Kỹ năng Thao tác & Lắp ráp', shortLabel: 'Thao tác' },
    { key: 'Thuyết trình & Báo cáo', shortLabel: 'Thuyết trình' },
    { key: 'Tinh thần Đồng đội', shortLabel: 'Đồng đội' },
    { key: 'Sáng tạo & Cải tiến', shortLabel: 'Sáng tạo' }
];

function parseSkillPercent(raw, fallback = 85) {
    if (typeof raw === 'number' && !Number.isNaN(raw)) {
        return Math.min(100, Math.max(0, Math.round(raw)));
    }
    if (typeof raw === 'string') {
        const parsed = parseInt(raw.replace('%', '').trim(), 10);
        if (!Number.isNaN(parsed)) {
            return Math.min(100, Math.max(0, parsed));
        }
    }
    return fallback;
}

function formatDateVN(dateInput) {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
}

function normalizeImageUrl(val) {
    if (!val || typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed) return '';
    return driveImage(trimmed) || trimmed;
}

function getFallbackDriveUrl(currentSrc) {
    if (!currentSrc || typeof currentSrc !== 'string') return '';
    const lh3Match = currentSrc.match(/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
    if (lh3Match) {
        return `https://drive.google.com/thumbnail?id=${lh3Match[1]}&sz=w1000`;
    }
    const thumbMatch = currentSrc.match(/drive\.google\.com\/thumbnail\?id=([a-zA-Z0-9_-]+)/);
    if (thumbMatch) {
        return `https://lh3.googleusercontent.com/d/${thumbMatch[1]}=w800`;
    }
    return '';
}

// Biểu đồ Radar 5 trục bằng SVG thuần (sắc nét trên mọi thiết bị và khi in PDF)
function SvgRadarChart({ skills }) {
    const size = 260;
    const center = size / 2;
    const radius = 82;
    const totalAxes = SKILL_DEFINITIONS.length;

    const getCoordinates = (index, valuePercent) => {
        const angle = ((Math.PI * 2) / totalAxes) * index - Math.PI / 2;
        const r = (radius * valuePercent) / 100;
        return {
            x: center + r * Math.cos(angle),
            y: center + r * Math.sin(angle)
        };
    };

    const points = SKILL_DEFINITIONS.map((s, i) => {
        const val = parseSkillPercent(skills?.[s.key], 85);
        return getCoordinates(i, val);
    });
    const polygonPoints = points.map((p) => `${p.x},${p.y}`).join(' ');

    return (
        <div className="flex flex-col items-center justify-center">
            <svg
                viewBox={`0 0 ${size} ${size}`}
                className="w-full max-w-[260px] h-auto overflow-visible"
                role="img"
                aria-label="Biểu đồ đánh giá năng lực 5 trục"
            >
                {/* Lưới đa giác nền (25%, 50%, 75%, 100%) */}
                {[0.25, 0.5, 0.75, 1].map((level, lIdx) => {
                    const gridPts = SKILL_DEFINITIONS.map((_, i) => {
                        const angle = ((Math.PI * 2) / totalAxes) * i - Math.PI / 2;
                        const r = radius * level;
                        return `${center + r * Math.cos(angle)},${center + r * Math.sin(angle)}`;
                    }).join(' ');
                    return (
                        <polygon
                            key={lIdx}
                            points={gridPts}
                            fill={lIdx === 3 ? '#f8fafc' : 'none'}
                            stroke="#e2e8f0"
                            strokeWidth="1"
                        />
                    );
                })}

                {/* Các trục nối tâm */}
                {SKILL_DEFINITIONS.map((_, i) => {
                    const outer = getCoordinates(i, 100);
                    return (
                        <line
                            key={i}
                            x1={center}
                            y1={center}
                            x2={outer.x}
                            y2={outer.y}
                            stroke="#e2e8f0"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                        />
                    );
                })}

                {/* Đa giác điểm của học viên */}
                <polygon
                    points={polygonPoints}
                    fill="rgba(3, 116, 218, 0.16)"
                    stroke="#0374da"
                    strokeWidth="2"
                />

                {/* Điểm nút và nhãn */}
                {SKILL_DEFINITIONS.map((s, i) => {
                    const pt = points[i];
                    const labelPt = getCoordinates(i, 124);
                    const val = parseSkillPercent(skills?.[s.key], 85);
                    return (
                        <g key={s.key}>
                            <circle
                                cx={pt.x}
                                cy={pt.y}
                                r="3.5"
                                fill="#0374da"
                                stroke="#ffffff"
                                strokeWidth="1.5"
                            />
                            <text
                                x={labelPt.x}
                                y={labelPt.y}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize="10.5"
                                fontWeight="600"
                                fill="#475569"
                            >
                                {s.shortLabel} ({val}%)
                            </text>
                        </g>
                    );
                })}
            </svg>
        </div>
    );
}

export default function StudentPortfolioSharePage({ params }) {
    // Un-wrap params theo chuẩn Next.js 15+
    const resolvedParams = use(params);
    const { courseId, studentId } = resolvedParams;

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState('');
    const [copied, setCopied] = useState(false);
    const [lightboxPhoto, setLightboxPhoto] = useState(null);
    const [activeVideo, setActiveVideo] = useState(null);

    useEffect(() => {
        async function fetchPortfolio() {
            try {
                setLoading(true);
                const isPreview =
                    typeof window !== 'undefined' &&
                    new URLSearchParams(window.location.search).get('preview') === 'true';
                const query = new URLSearchParams({
                    courseId: String(courseId),
                    studentId: String(studentId)
                });
                if (isPreview) {
                    query.set('preview', 'true');
                }

                const res = await fetch(`/api/share/portfolio?${query.toString()}`);
                const json = await res.json();

                if (!res.ok || json.status !== 2) {
                    setErrorMsg(json.mes || 'Không thể tải hồ sơ học sinh.');
                    setData(null);
                } else {
                    setData(json);
                    setErrorMsg('');
                }
            } catch {
                setErrorMsg('Lỗi kết nối máy chủ, vui lòng thử lại sau.');
            } finally {
                setLoading(false);
            }
        }
        if (courseId && studentId) {
            fetchPortfolio();
        }
    }, [courseId, studentId]);

    useEffect(() => {
        if (!lightboxPhoto && !activeVideo) return;
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                setLightboxPhoto(null);
                setActiveVideo(null);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [lightboxPhoto, activeVideo]);

    const handleDownloadImage = (url, name) => {
        if (!url) return;
        const link = document.createElement('a');
        link.href = driveImage(url) || url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.download = `${name || 'portfolio'}.jpg`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleCopyLink = async () => {
        if (typeof window === 'undefined') return;
        try {
            const url = window.location.href;
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(url);
            } else {
                const textarea = document.createElement('textarea');
                textarea.value = url;
                textarea.style.position = 'fixed';
                textarea.style.opacity = '0';
                document.body.appendChild(textarea);
                textarea.select();
                document.execCommand('copy');
                document.body.removeChild(textarea);
            }
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    };

    const handlePrint = () => {
        if (typeof window !== 'undefined') {
            window.print();
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
                <div className="text-center">
                    <div className="w-8 h-8 border-2 border-[#0374da] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                    <p className="text-sm text-slate-500">Đang tải hồ sơ năng lực e-Portfolio...</p>
                </div>
            </div>
        );
    }

    if (errorMsg || !data) {
        return (
            <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
                <div className="bg-white max-w-md w-full p-6 rounded-2xl border border-slate-200 shadow-xs text-center">
                    <div className="w-12 h-12 bg-slate-100 rounded-xl flex items-center justify-center mx-auto mb-3 text-slate-500">
                        <BookOpen className="w-6 h-6" />
                    </div>
                    <h2 className="text-base font-semibold text-slate-900 mb-1.5">Thông báo</h2>
                    <p className="text-sm text-slate-600 leading-relaxed">{errorMsg}</p>
                </div>
            </div>
        );
    }

    const { student = {}, course = {}, publishedAt } = data;

    // Ưu tiên ảnh chân dung student.avatar cho Profile Hero
    const heroAvatarSrc =
        driveImage(student.avatar || student.coverImg) || '/assets/default-avatar.png';

    // Bộ sưu tập hình ảnh thực hành (thêm coverImg nếu tồn tại và khác avatar/projectImg1/projectImg2)
    const normalizedAvatar = normalizeImageUrl(student.avatar);
    const normalizedProj1 = normalizeImageUrl(student.projectImg1);
    const normalizedProj2 = normalizeImageUrl(student.projectImg2);
    const normalizedCover = normalizeImageUrl(student.coverImg);

    const galleryPhotos = [];
    if (student.projectImg1) {
        galleryPhotos.push({
            id: 'project-1',
            rawUrl: student.projectImg1,
            src: normalizedProj1,
            title: 'Quá trình thao tác kỹ thuật',
            downloadName: `${student.ID || studentId}_thao_tac`
        });
    }
    if (student.projectImg2) {
        galleryPhotos.push({
            id: 'project-2',
            rawUrl: student.projectImg2,
            src: normalizedProj2,
            title: 'Thành phẩm & Báo cáo đồ án',
            downloadName: `${student.ID || studentId}_thanh_pham`
        });
    }
    if (
        normalizedCover &&
        normalizedCover !== normalizedAvatar &&
        normalizedCover !== normalizedProj1 &&
        normalizedCover !== normalizedProj2
    ) {
        galleryPhotos.push({
            id: 'cover-activity',
            rawUrl: student.coverImg,
            src: normalizedCover,
            title: 'Khoảnh khắc hoạt động học tập',
            downloadName: `${student.ID || studentId}_hoat_dong`
        });
    }

    const topics = Array.isArray(course.topics) ? course.topics : [];
    const videos = Array.isArray(student.videos) ? student.videos : [];
    const hasMediaSection = galleryPhotos.length > 0 || videos.length > 0;

    const startFormatted = formatDateVN(course.startDate);
    const endFormatted = formatDateVN(course.endDate);
    const dateRangeText =
        startFormatted && endFormatted
            ? `${startFormatted} – ${endFormatted}`
            : startFormatted || endFormatted || '';

    const certifiedDateText = formatDateVN(publishedAt) || 'Đã hoàn thành';
    const totalAttended = student.totalAttended ?? 0;
    const totalLessons = student.totalLessons ?? 0;
    const totalTopicsCount = topics.length || totalLessons || 0;

    return (
        <div className="min-h-screen bg-slate-100 text-slate-800 py-6 px-3 sm:px-6 print:bg-white print:p-0">
            <ZaloBrowserGuard />

            <div className="max-w-3xl mx-auto bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden print:overflow-visible print:shadow-none print:border-0 print:rounded-none">
                {/* 1. Header Chứng Nhận */}
                <header className="bg-[#0f294d] border-t-4 border-t-[#0374da] px-6 py-7 sm:px-8 sm:py-8 print:py-4 print:px-5 text-center">
                    <p
                        className="text-[11px] uppercase tracking-widest font-semibold mb-2"
                        style={{ color: '#bae6fd' }}
                    >
                        SysAir STEM Education &bull; Hồ Sơ Năng Lực
                    </p>
                    <h1
                        className="text-xl sm:text-2xl font-bold tracking-tight mb-2.5"
                        style={{ color: '#ffffff' }}
                    >
                        {course.bookName || course.type || 'Chương trình Đào tạo STEM'}
                    </h1>
                    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs">
                        {course.code && (
                            <p
                                className="inline-flex items-center gap-1.5 text-xs font-medium"
                                style={{ color: '#e2e8f0' }}
                            >
                                <Award className="w-3.5 h-3.5 shrink-0" style={{ color: '#7dd3fc' }} />
                                <span>Mã lớp: {course.code}</span>
                            </p>
                        )}
                        {dateRangeText && (
                            <p
                                className="inline-flex items-center gap-1.5 text-xs font-medium"
                                style={{ color: '#cbd5e1' }}
                            >
                                <Calendar className="w-3.5 h-3.5 shrink-0" style={{ color: '#7dd3fc' }} />
                                <span>{dateRangeText}</span>
                            </p>
                        )}
                    </div>
                </header>

                {/* 2. Utility Bar */}
                <div className="print:hidden bg-sky-50/70 border-b border-slate-200/80 px-5 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <Link
                        href={`/share/student/${student.ID || studentId}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0374da] hover:underline no-underline"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Xem Hồ Sơ Năng Lực Tổng Thể</span>
                    </Link>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCopyLink}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
                        >
                            {copied ? (
                                <>
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    <span className="text-emerald-700">Đã sao chép</span>
                                </>
                            ) : (
                                <>
                                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Sao chép liên kết</span>
                                </>
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={handlePrint}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
                        >
                            <Printer className="w-3.5 h-3.5 text-slate-500" />
                            <span>In / Lưu PDF</span>
                        </button>
                    </div>
                </div>

                {/* 3. Profile Hero & 3 KPI Pills */}
                <section className="p-6 sm:p-8 print:py-3.5 print:px-5 border-b border-slate-100 break-inside-avoid">
                    <div className="flex flex-col sm:flex-row print:flex-row items-center sm:items-start print:items-center gap-5 print:gap-4">
                        <img
                            src={heroAvatarSrc}
                            alt={student.name || 'Học viên'}
                            referrerPolicy="no-referrer"
                            className="w-24 h-24 rounded-2xl object-cover border-2 border-slate-200 shrink-0 bg-slate-50"
                            onError={(e) => {
                                const fb = getFallbackDriveUrl(e.currentTarget.src);
                                if (fb && e.currentTarget.dataset.fbTried !== '1') {
                                    e.currentTarget.dataset.fbTried = '1';
                                    e.currentTarget.src = fb;
                                    return;
                                }
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = '/assets/default-avatar.png';
                            }}
                        />

                        <div className="flex-1 w-full text-center sm:text-left">
                            <div className="mb-4">
                                <h2 className="text-xl font-bold text-slate-900 mb-1">
                                    {student.name || 'Học viên'}
                                </h2>
                                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1 text-xs text-slate-500">
                                    <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                        <User className="w-3.5 h-3.5 text-slate-400" />
                                        Mã học viên: {student.ID || studentId}
                                    </span>
                                    {student.school && (
                                        <span className="inline-flex items-center gap-1 text-slate-500">
                                            <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                                            {student.school}
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* 3 KPI Boxes */}
                            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                                <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5 text-center sm:text-left">
                                    <p className="text-[11px] font-medium text-slate-500 mb-0.5">
                                        Chuyên cần
                                    </p>
                                    <p className="text-sm font-bold text-slate-900">
                                        {totalAttended}/{totalLessons} buổi
                                    </p>
                                </div>

                                <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5 text-center sm:text-left">
                                    <p className="text-[11px] font-medium text-slate-500 mb-0.5">
                                        Nội dung đào tạo
                                    </p>
                                    <p className="text-sm font-bold text-slate-900">
                                        {totalTopicsCount} chủ đề
                                    </p>
                                </div>

                                <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5 text-center sm:text-left">
                                    <p className="text-[11px] font-medium text-slate-500 mb-0.5">
                                        Chứng nhận
                                    </p>
                                    <p className="text-sm font-bold text-[#0374da]">
                                        {certifiedDateText}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* 4. Nhận Xét Từ Giáo Viên */}
                {student.comment && (
                    <section className="p-6 sm:p-8 print:py-3.5 print:px-5 border-b border-slate-100 break-inside-avoid">
                        <h3 className="text-xs uppercase font-bold text-slate-500 tracking-wider mb-3 print:mb-2">
                            Nhận xét từ giáo viên
                        </h3>
                        <div className="border-l-4 border-[#0374da] bg-slate-50/60 rounded-r-xl p-4 sm:p-5">
                            <p className="text-sm leading-relaxed text-slate-700 italic">
                                &ldquo;{student.comment}&rdquo;
                            </p>
                            {(course.teacherName || course.areaName) && (
                                <div className="mt-3 pt-3 border-t border-slate-200/70 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                    {course.teacherName && (
                                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                                            <User className="w-3.5 h-3.5 text-[#0374da]" />
                                            Giảng viên hướng dẫn: {course.teacherName}
                                        </span>
                                    )}
                                    {course.areaName && (
                                        <span className="inline-flex items-center gap-1.5 text-slate-500">
                                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                            {course.areaName}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    </section>
                )}

                {/* 5. Đánh Giá Năng Lực 5 Trục */}
                <section className="p-6 sm:p-8 print:py-3.5 print:px-5 border-b border-slate-100 break-inside-avoid">
                    <div className="flex items-center gap-2 mb-5 print:mb-2">
                        <Award className="w-4 h-4 text-[#0374da]" />
                        <h3 className="text-xs uppercase font-bold text-slate-500 tracking-wider">
                            Đánh giá năng lực 5 trục
                        </h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-6 print:gap-4 items-center">
                        <div className="py-2">
                            <SvgRadarChart skills={student.skills} />
                        </div>

                        <div className="space-y-3.5">
                            {SKILL_DEFINITIONS.map((skill) => {
                                const percent = parseSkillPercent(student.skills?.[skill.key], 85);
                                return (
                                    <div key={skill.key}>
                                        <div className="flex items-center justify-between text-xs mb-1.5">
                                            <span className="font-medium text-slate-700">
                                                {skill.key}
                                            </span>
                                            <span className="font-bold text-[#0374da] tabular-nums">
                                                {percent}%
                                            </span>
                                        </div>
                                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                            <div
                                                className="h-full bg-[#0374da] rounded-full transition-all"
                                                style={{ width: `${percent}%` }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {/* 6. Lộ Trình Kiến Thức Đã Hoàn Thành */}
                {topics.length > 0 && (
                    <section className="p-6 sm:p-8 print:py-3.5 print:px-5 border-b border-slate-100 break-inside-avoid">
                        <div className="flex items-center justify-between gap-2 mb-4 print:mb-2">
                            <div className="flex items-center gap-2">
                                <BookOpen className="w-4 h-4 text-[#0374da]" />
                                <h3 className="text-xs uppercase font-bold text-slate-500 tracking-wider">
                                    Lộ trình kiến thức đã hoàn thành
                                </h3>
                            </div>
                            <span className="text-xs font-medium text-slate-500">
                                {topics.length} chủ đề
                            </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-2.5 print:gap-2">
                            {topics.map((topic, idx) => {
                                const attended = Boolean(topic.attended);
                                const lessonNum = topic.index ?? idx + 1;
                                return (
                                    <div
                                        key={`${lessonNum}-${topic.name || idx}`}
                                        className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/80"
                                    >
                                        <CheckCircle2
                                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                                                attended ? 'text-emerald-600' : 'text-slate-300'
                                            }`}
                                        />
                                        <div className="min-w-0 text-xs leading-relaxed">
                                            <span className="font-semibold text-slate-900">
                                                Buổi {lessonNum}:
                                            </span>{' '}
                                            <span className="text-slate-700">
                                                {topic.name || 'Nội dung thực hành'}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* 7. Minh Chứng Thực Hành (Ảnh & Video) */}
                {hasMediaSection && (
                    <section className="p-6 sm:p-8 print:py-3.5 print:px-5 border-b border-slate-100 space-y-7 print:space-y-4">
                        {/* Hình ảnh hoạt động & dự án */}
                        {galleryPhotos.length > 0 && (
                            <div className="break-inside-avoid">
                                <div className="flex items-center gap-2 mb-4">
                                    <ImageIcon className="w-4 h-4 text-[#0374da]" />
                                    <h3 className="text-xs uppercase font-bold text-slate-500 tracking-wider">
                                        Hình ảnh hoạt động &amp; Dự án
                                    </h3>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 print:gap-3">
                                    {galleryPhotos.map((photo) => (
                                        <div
                                            key={photo.id}
                                            className="bg-slate-50 rounded-xl border border-slate-200/80 overflow-hidden flex flex-col"
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setLightboxPhoto(photo)}
                                                className="block w-full aspect-[4/3] overflow-hidden bg-slate-100 cursor-zoom-in focus:outline-none"
                                                aria-label={`Xem phóng to ${photo.title}`}
                                            >
                                                <img
                                                    src={photo.src}
                                                    alt={photo.title}
                                                    referrerPolicy="no-referrer"
                                                    loading="lazy"
                                                    className="w-full h-full object-cover hover:scale-[1.02] transition-transform duration-200"
                                                    onError={(e) => {
                                                        const fb = getFallbackDriveUrl(e.currentTarget.src);
                                                        if (fb && e.currentTarget.dataset.fbTried !== '1') {
                                                            e.currentTarget.dataset.fbTried = '1';
                                                            e.currentTarget.src = fb;
                                                        }
                                                    }}
                                                />
                                            </button>
                                            <div className="px-3.5 py-2.5 bg-white border-t border-slate-100 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-slate-700 truncate">
                                                    {photo.title}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handleDownloadImage(
                                                            photo.rawUrl,
                                                            photo.downloadName
                                                        )
                                                    }
                                                    className="print:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors shrink-0 cursor-pointer"
                                                >
                                                    <Download className="w-3 h-3" />
                                                    <span>Tải ảnh</span>
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Video thực hành & thuyết trình của bé (ẩn khi in PDF vì video không phát được trên giấy) */}
                        {videos.length > 0 && (
                            <div className="break-inside-avoid print:hidden">
                                <div className="flex items-center gap-2 mb-4">
                                    <Video className="w-4 h-4 text-[#0374da]" />
                                    <h3 className="text-xs uppercase font-bold text-slate-500 tracking-wider">
                                        Video thực hành &amp; Thuyết trình của bé
                                    </h3>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 print:gap-3">
                                    {videos.map((video, idx) => {
                                        const thumbSrc = video.thumbnailUrl
                                            ? driveImage(video.thumbnailUrl) || video.thumbnailUrl
                                            : '';
                                        const videoLabel =
                                            video.topicName ||
                                            video.name ||
                                            `Video thực hành #${idx + 1}`;
                                        return (
                                            <button
                                                key={video.id || idx}
                                                type="button"
                                                onClick={() => setActiveVideo(video)}
                                                className="group text-left bg-slate-50 rounded-xl border border-slate-200/80 overflow-hidden hover:border-[#0374da]/50 transition-colors cursor-pointer"
                                            >
                                                <div className="relative aspect-video w-full bg-slate-900 overflow-hidden flex items-center justify-center">
                                                    {thumbSrc ? (
                                                        <img
                                                            src={thumbSrc}
                                                            alt={videoLabel}
                                                            referrerPolicy="no-referrer"
                                                            loading="lazy"
                                                            className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
                                                            onError={(e) => {
                                                                const fb = getFallbackDriveUrl(e.currentTarget.src);
                                                                if (fb && e.currentTarget.dataset.fbTried !== '1') {
                                                                    e.currentTarget.dataset.fbTried = '1';
                                                                    e.currentTarget.src = fb;
                                                                }
                                                            }}
                                                        />
                                                    ) : (
                                                        <div className="flex flex-col items-center justify-center text-slate-400">
                                                            <Video className="w-8 h-8 mb-1" />
                                                        </div>
                                                    )}
                                                    <div className="print:hidden absolute inset-0 bg-slate-950/25 group-hover:bg-slate-950/35 transition-colors flex items-center justify-center">
                                                        <span className="w-11 h-11 rounded-full bg-white/95 text-[#0374da] flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                                                            <Play className="w-5 h-5 fill-current ml-0.5" />
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="px-3.5 py-2.5 bg-white border-t border-slate-100">
                                                    {video.lessonIndex != null && (
                                                        <p className="text-[11px] font-semibold text-[#0374da] mb-0.5">
                                                            Buổi {video.lessonIndex}
                                                        </p>
                                                    )}
                                                    <p className="text-xs font-semibold text-slate-800 line-clamp-1">
                                                        {videoLabel}
                                                    </p>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* 8. Footer Xác Thực */}
                <footer className="px-6 sm:px-8 py-4 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-1.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-600">
                        Mã hồ sơ: {course.code || courseId}-{student.ID || studentId}
                    </span>
                    <span>SysAir STEM Education</span>
                </footer>
            </div>

            {/* Lightbox Modal cho hình ảnh */}
            {lightboxPhoto && (
                <div
                    className="print:hidden fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
                    onClick={() => setLightboxPhoto(null)}
                    role="dialog"
                    aria-modal="true"
                    aria-label={lightboxPhoto.title}
                >
                    <div
                        className="relative max-w-4xl w-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-700"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
                            <p
                                className="text-sm font-semibold truncate pr-4"
                                style={{ color: '#ffffff' }}
                            >
                                {lightboxPhoto.title}
                            </p>
                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={() =>
                                        handleDownloadImage(
                                            lightboxPhoto.rawUrl,
                                            lightboxPhoto.downloadName
                                        )
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 transition-colors cursor-pointer"
                                    style={{ color: '#f8fafc' }}
                                >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Tải ảnh</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLightboxPhoto(null)}
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
                                    style={{ color: '#f8fafc' }}
                                    aria-label="Đóng ảnh"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                        <div className="bg-slate-950 flex items-center justify-center max-h-[80vh]">
                            <img
                                src={lightboxPhoto.src}
                                alt={lightboxPhoto.title}
                                referrerPolicy="no-referrer"
                                className="max-h-[80vh] w-auto max-w-full object-contain"
                                onError={(e) => {
                                    const fb = getFallbackDriveUrl(e.currentTarget.src);
                                    if (fb && e.currentTarget.dataset.fbTried !== '1') {
                                        e.currentTarget.dataset.fbTried = '1';
                                        e.currentTarget.src = fb;
                                    }
                                }}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* Video Player Modal */}
            {activeVideo && (
                <div
                    className="print:hidden fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
                    onClick={() => setActiveVideo(null)}
                    role="dialog"
                    aria-modal="true"
                    aria-label={activeVideo.topicName || activeVideo.name || 'Video thực hành'}
                >
                    <div
                        className="relative max-w-4xl w-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-700"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
                            <p
                                className="text-sm font-semibold truncate pr-4"
                                style={{ color: '#ffffff' }}
                            >
                                {activeVideo.lessonIndex != null
                                    ? `Buổi ${activeVideo.lessonIndex}: `
                                    : ''}
                                {activeVideo.topicName || activeVideo.name || 'Video thực hành'}
                            </p>
                            <button
                                type="button"
                                onClick={() => setActiveVideo(null)}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 transition-colors shrink-0 cursor-pointer"
                                style={{ color: '#f8fafc' }}
                                aria-label="Đóng video"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                        <div className="aspect-video w-full bg-black">
                            {activeVideo.embedUrl ? (
                                <iframe
                                    src={activeVideo.embedUrl}
                                    title={activeVideo.name || 'Video thực hành'}
                                    className="w-full h-full border-0"
                                    allow="autoplay; fullscreen"
                                    allowFullScreen
                                />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                    <p className="text-sm" style={{ color: '#cbd5e1' }}>
                                        Không tìm thấy nguồn phát video.
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
