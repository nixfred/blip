// missing-files.ts
var AUTO_MAX = 32 * 1024 * 1024;
var fileOf = (job) => job.source || job.id;
function canAsk(job) {
  if (job.asked || job.sticker)
    return false;
  return job.action !== "" || typeof job.bytes === "number" && job.bytes > 0 && job.bytes <= AUTO_MAX;
}
function added(jobs, job) {
  if (!jobs.some((j) => j.id === job.id))
    return jobs.concat([job]);
  if (job.action === "")
    return jobs;
  return jobs.map((j) => j.id === job.id ? job : j);
}
function nextJob(jobs, inSight, held) {
  return jobs.find((j) => j.action !== "") ?? (held ? undefined : jobs.find((j) => inSight(fileOf(j)))) ?? null;
}
function clickedOnly(jobs) {
  return jobs.filter((j) => j.action !== "");
}
function waits(jobs, file, held) {
  return jobs.some((j) => fileOf(j) === file && (j.action !== "" || !held));
}
export {
  waits,
  nextJob,
  fileOf,
  clickedOnly,
  canAsk,
  added,
  AUTO_MAX
};
