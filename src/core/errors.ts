/** 面向用户的错误：message 直接展示给用户，detail 仅用于日志 */
export class UserFacingError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'UserFacingError';
  }
}
