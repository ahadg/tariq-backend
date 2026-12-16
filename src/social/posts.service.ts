import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RelationsService } from './relations.service';
import { avatarUrl } from '../avatars/avatar-url';
import type { CreatePostDto } from './dto';
import { metric } from '../common/metrics';
import { assertClean } from './word-filter';

const KINDS = ['ameen', 'jazak', 'mashallah'] as const;
const nameOf = (n?: string | null) => n || 'Tariq member';

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rel: RelationsService,
  ) {}

  /** "friends": your posts and your friends'. "ummah": every member's ummah posts. Newest first. */
  async feed(userId: string, scope: 'friends' | 'ummah' = 'friends', before?: string, limit = 30) {
    const [friends, blocked, reported] = await Promise.all([this.rel.friendIds(userId), this.rel.blockedIds(userId), this.rel.reportedIds(userId, 'post')]);
    const where =
      scope === 'ummah'
        ? { visibility: 'ummah', userId: { notIn: blocked } }
        : { userId: { in: [userId, ...friends.filter((f) => !blocked.includes(f))] } };
    const posts = await this.prisma.post.findMany({
      where: { ...where, id: { notIn: reported }, ...(before ? { createdAt: { lt: new Date(before) } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 50),
      include: { user: { select: { displayName: true, avatarAt: true } }, _count: { select: { comments: true } } },
    });
    return { posts: await this.decorate(userId, posts) };
  }

  async create(userId: string, dto: CreatePostDto) {
    assertClean(dto.text);
    const post = await this.prisma.post.create({
      data: { userId, kind: dto.kind, text: dto.text.trim(), visibility: dto.visibility ?? 'friends' },
      include: { user: { select: { displayName: true, avatarAt: true } }, _count: { select: { comments: true } } },
    });
    metric('post.created', { kind: dto.kind, visibility: post.visibility });
    return (await this.decorate(userId, [post]))[0];
  }

  async remove(userId: string, postId: string) {
    const { count } = await this.prisma.post.deleteMany({ where: { id: postId, userId } });
    if (!count) throw new NotFoundException();
  }

  /** Taps a reaction on or off. */
  async react(userId: string, postId: string, kind: string) {
    await this.visible(userId, postId);
    const key = { postId_userId_kind: { postId, userId, kind } };
    const exists = await this.prisma.reaction.findUnique({ where: key });
    if (exists) await this.prisma.reaction.delete({ where: key });
    else await this.prisma.reaction.create({ data: { postId, userId, kind } });
    const post = await this.prisma.post.findUniqueOrThrow({
      where: { id: postId },
      include: { user: { select: { displayName: true, avatarAt: true } }, _count: { select: { comments: true } } },
    });
    return (await this.decorate(userId, [post]))[0];
  }

  async comments(userId: string, postId: string) {
    await this.visible(userId, postId);
    const [blocked, reported] = await Promise.all([this.rel.blockedIds(userId), this.rel.reportedIds(userId, 'comment')]);
    const rows = await this.prisma.comment.findMany({
      where: { postId, userId: { notIn: blocked }, id: { notIn: reported } },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: { user: { select: { displayName: true, avatarAt: true } } },
    });
    return rows.map((c) => ({ id: c.id, author: { id: c.userId, name: nameOf(c.user.displayName), avatarUrl: avatarUrl(c.userId, c.user.avatarAt) }, text: c.text, createdAt: c.createdAt, mine: c.userId === userId }));
  }

  async comment(userId: string, postId: string, text: string) {
    assertClean(text);
    await this.visible(userId, postId);
    const c = await this.prisma.comment.create({ data: { postId, userId, text: text.trim() }, include: { user: { select: { displayName: true, avatarAt: true } } } });
    return { id: c.id, author: { id: userId, name: nameOf(c.user.displayName), avatarUrl: avatarUrl(userId, c.user.avatarAt) }, text: c.text, createdAt: c.createdAt, mine: true };
  }

  /** Your own comment, or any comment on your post. */
  async removeComment(userId: string, commentId: string) {
    const c = await this.prisma.comment.findUnique({ where: { id: commentId }, include: { post: { select: { userId: true } } } });
    if (!c || (c.userId !== userId && c.post.userId !== userId)) throw new NotFoundException();
    await this.prisma.comment.delete({ where: { id: commentId } });
  }

  /** Throws unless this user may see the post. */
  private async visible(userId: string, postId: string) {
    const post = await this.prisma.post.findUnique({ where: { id: postId }, select: { userId: true, visibility: true } });
    if (!post) throw new NotFoundException();
    if (post.userId === userId) return post;
    if (await this.rel.isBlocked(userId, post.userId)) throw new NotFoundException();
    if (post.visibility === 'friends' && !(await this.rel.pair(userId, post.userId))) throw new ForbiddenException();
    return post;
  }

  private async decorate(
    userId: string,
    posts: { id: string; userId: string; kind: string; text: string; visibility: string; createdAt: Date; user: { displayName: string | null; avatarAt: Date | null }; _count: { comments: number } }[],
  ) {
    const ids = posts.map((p) => p.id);
    const [counts, mine] = await Promise.all([
      this.prisma.reaction.groupBy({ by: ['postId', 'kind'], where: { postId: { in: ids } }, _count: { _all: true } }),
      this.prisma.reaction.findMany({ where: { postId: { in: ids }, userId }, select: { postId: true, kind: true } }),
    ]);
    return posts.map((p) => ({
      id: p.id,
      author: { id: p.userId, name: nameOf(p.user.displayName), avatarUrl: avatarUrl(p.userId, p.user.avatarAt) },
      kind: p.kind,
      text: p.text,
      visibility: p.visibility,
      createdAt: p.createdAt,
      reactions: Object.fromEntries(KINDS.map((k) => [k, counts.find((c) => c.postId === p.id && c.kind === k)?._count._all ?? 0])),
      myReactions: mine.filter((m) => m.postId === p.id).map((m) => m.kind),
      comments: p._count.comments,
      mine: p.userId === userId,
    }));
  }
}
