/**
 * Pure helper to determine per-lesson media and comment completeness
 * for checked-in (present) students only.
 * Works in both Client and Server components.
 */

function normalizeStudentNameMap(studentNameMap) {
    const map = new Map();
    if (!studentNameMap) return map;

    if (studentNameMap instanceof Map) {
        for (const [key, value] of studentNameMap.entries()) {
            if (key != null && value != null && String(value).trim() !== '') {
                map.set(String(key), String(value));
            }
        }
        return map;
    }

    if (Array.isArray(studentNameMap)) {
        for (const item of studentNameMap) {
            if (!item || item.ID == null) continue;
            const name = item.Name ?? item.name;
            if (name != null && String(name).trim() !== '') {
                map.set(String(item.ID), String(name));
            }
        }
        return map;
    }

    if (typeof studentNameMap === 'object') {
        for (const [key, value] of Object.entries(studentNameMap)) {
            if (value != null && String(value).trim() !== '') {
                map.set(String(key), String(value));
            }
        }
    }

    return map;
}

/**
 * Compute missing media and missing comments for checked-in students in a lesson.
 *
 * @param {Object} course - Course object containing `Student: [{ ID, Learn: [{ Lesson, Checkin, Cmt, CmtFn, Image }] }]`
 * @param {Object} lesson - Single lesson object from `course.Detail` containing `_id`, `DetailImage`, `Videos`
 * @param {Map|Object|Array|null} [studentNameMap=null] - Optional Map, plain object, or array of `{ ID, Name }`
 * @returns {{
 *   presentCount: number,
 *   missingMedia: Array<{ id: string, name: string }>,
 *   missingComments: Array<{ id: string, name: string }>,
 *   missingMediaSet: Set<string>,
 *   missingCommentSet: Set<string>,
 *   isMediaComplete: boolean,
 *   isCommentComplete: boolean,
 *   isAllComplete: boolean
 * }}
 */
export function getLessonMissingDetails(course, lesson, studentNameMap = null) {
    const missingMedia = [];
    const missingComments = [];

    if (!lesson || lesson._id == null) {
        return {
            presentCount: 0,
            missingMedia,
            missingComments,
            missingMediaSet: new Set(),
            missingCommentSet: new Set(),
            isMediaComplete: false,
            isCommentComplete: false,
            isAllComplete: false,
        };
    }

    const lessonId = String(lesson._id);
    const nameMap = normalizeStudentNameMap(studentNameMap);

    const taggedSet = new Set();
    const mediaItems = [
        ...(Array.isArray(lesson.DetailImage) ? lesson.DetailImage : []),
        ...(Array.isArray(lesson.Videos) ? lesson.Videos : []),
    ];

    for (const item of mediaItems) {
        if (item && item.isRejected !== true && Array.isArray(item.taggedStudentIds)) {
            for (const tid of item.taggedStudentIds) {
                if (tid != null && String(tid).trim() !== '') {
                    taggedSet.add(String(tid));
                }
            }
        }
    }

    const students = Array.isArray(course?.Student) ? course.Student : [];
    let presentCount = 0;

    for (const stu of students) {
        if (!stu || stu.ID == null) continue;
        const learnList = Array.isArray(stu.Learn) ? stu.Learn : [];
        const lr = learnList.find(
            (entry) =>
                entry &&
                entry.Lesson != null &&
                String(entry.Lesson) === lessonId &&
                Number(entry.Checkin) === 1
        );

        if (!lr) continue;

        presentCount++;
        const sid = String(stu.ID);
        const resolvedName = nameMap.get(sid) || stu.Name || stu.name || sid;

        const hasPersonalMedia = Array.isArray(lr.Image) && lr.Image.length > 0;
        const hasTaggedMedia = taggedSet.has(sid);
        if (!hasPersonalMedia && !hasTaggedMedia) {
            missingMedia.push({ id: sid, name: resolvedName });
        }

        const hasComment =
            (typeof lr.CmtFn === 'string' && lr.CmtFn.trim().length > 0) ||
            (Array.isArray(lr.Cmt) && lr.Cmt.length > 0);
        if (!hasComment) {
            missingComments.push({ id: sid, name: resolvedName });
        }
    }

    return {
        presentCount,
        missingMedia,
        missingComments,
        missingMediaSet: new Set(missingMedia.map((x) => x.id)),
        missingCommentSet: new Set(missingComments.map((x) => x.id)),
        isMediaComplete: presentCount > 0 && missingMedia.length === 0,
        isCommentComplete: presentCount > 0 && missingComments.length === 0,
        isAllComplete: presentCount > 0 && missingMedia.length === 0 && missingComments.length === 0,
    };
}
